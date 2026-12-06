(function () {
  let databasePromise;
  let storageGeneration = 0;
  const writes = new Map();
  const transferKey = ['connection-hub', 'lake-package'];

  function stagedTransferKey(owner) {
    if (owner === undefined) return transferKey;
    if (typeof owner !== 'string' || !owner || owner.length > 200) {
      throw new Error('Sign in to the Lake account that selected this message.');
    }
    return ['connection-hub', 'lake-evidence', owner];
  }

  function readRecovery(key){
    try{
      const items=JSON.parse(localStorage.getItem(key+':recovery-copy')||'null');
      return Array.isArray(items)?items:undefined;
    }catch{return undefined;}
  }

  function mirror(key,items){
    if(!Array.isArray(items))return;
    try{
      const compact=JSON.stringify(items,(field,value)=>
        ['__lakeTideOverview', '__lakeOverviewMetadata', '__lakeDeferredData'].includes(field) ||
        (field==='data' && typeof value==='string' && value.startsWith('data:')) ? undefined : value);
      if(compact.length<=1500000)localStorage.setItem(key+':recovery-copy',compact);
      else localStorage.removeItem(key+':recovery-copy');
    }catch{
      // Never resurrect a stale copy after a successful deletion or edit.
      try{localStorage.removeItem(key+':recovery-copy');}catch{}
    }
  }

  function openDatabase() {
    if (databasePromise) return databasePromise;
    const opening = new Promise((resolve, reject) => {
      // Open the existing schema version. A new database starts at version 1.
      const request = indexedDB.open('great-lake-history');
      request.onupgradeneeded = () => {
        storageGeneration++;
        request.result.createObjectStore('accounts');
      };
      request.onsuccess = () => {
        const database = request.result;
        if (databasePromise !== opening) {
          database.close();
          return;
        }
        database.onclose = () => {
          storageGeneration++;
          forgetDatabase(opening);
        };
        database.onversionchange = event => {
          if (event.newVersion === null) storageGeneration++;
          forgetDatabase(opening);
          database.close();
        };
        resolve(database);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Close other Lake tabs to finish the storage upgrade.'));
    }).catch(error => {
      forgetDatabase(opening);
      throw error;
    });
    databasePromise = opening;
    return opening;
  }

  function forgetDatabase(opening) {
    if (databasePromise === opening) databasePromise = undefined;
  }

  async function startTransaction(mode, reconnect = true) {
    const opening = openDatabase();
    const database = await opening;
    try {
      return database.transaction('accounts', mode);
    } catch (error) {
      if (error.name !== 'InvalidStateError') throw error;
      forgetDatabase(opening);
      database.close();
      if (!reconnect) {
        throw new Error('Browser storage disconnected again. Reopen The Lake and try again.', { cause: error });
      }
      // No transaction started, so reconnecting cannot repeat a write.
      return startTransaction(mode, false);
    }
  }

  const tideKey=(key,id)=>[key,'tide',id];
  const isTideKey = key => typeof key === 'string' && (key === 'sessions' || key.endsWith('_sessions'));
  const isTideOverview = tide => tide?.__lakeTideOverview === true;

  function tideMetadata(tide) {
    const { history, __lakeTideOverview, __lakeOverviewMetadata, ...metadata } = tide;
    return metadata;
  }

  function toTideOverview(tide) {
    if (!Array.isArray(tide?.history) || isTideOverview(tide)) return tide;
    let deferred = false;
    const history = tide.history.map(message => {
      if (!Array.isArray(message?.attachments)) return message;
      let changed = false;
      const attachments = message.attachments.map(attachment => {
        if (typeof attachment?.data !== 'string' || !attachment.data) return attachment;
        const { data, ...metadata } = attachment;
        changed = deferred = true;
        return { ...metadata, __lakeDeferredData: true };
      });
      return changed ? { ...message, attachments } : message;
    });
    return deferred ? { ...tide, history, __lakeTideOverview: true,
      __lakeOverviewMetadata: JSON.stringify(tideMetadata(tide)) } : tide;
  }

  async function getRecord(key) {
    const transaction = await startTransaction('readonly');
    return new Promise((resolve, reject) => {
      const request = transaction.objectStore('accounts').get(key);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || new Error('Storage was interrupted.'));
    });
  }

  async function readTideIds(key) {
    await (writes.get(key) || Promise.resolve()).catch(() => {});
    const stored = await getRecord(key);
    const legacy = localStorage.getItem(key);
    if (Array.isArray(stored?.tideIds) && !legacy) return stored.tideIds;
    if (stored === undefined && !legacy && !readRecovery(key)) return [];

    let fromLocal;
    if (legacy) {
      try {
        fromLocal = JSON.parse(legacy);
        if (!Array.isArray(fromLocal)) throw new Error('Saved session history is not a list.');
      } catch (error) {
        if (!Array.isArray(stored?.tideIds) && !Array.isArray(stored)) throw error;
        if (Array.isArray(stored?.tideIds)) return stored.tideIds;
      }
    }
    const transaction = await startTransaction('readwrite');
    return new Promise((resolve, reject) => {
      const store = transaction.objectStore('accounts');
      const request = store.get(key);
      let ids;
      request.onsuccess = () => {
        const present = request.result;
        ids = Array.isArray(present?.tideIds) ? [...present.tideIds] : [];
        const known = new Set(ids);
        const initial = Array.isArray(present) ? present : present === undefined ? readRecovery(key) || [] : [];
        for (const tide of [...initial, ...(fromLocal || [])]) {
          if (known.has(tide.id)) continue;
          known.add(tide.id);
          ids.push(tide.id);
          store.put(tide, tideKey(key,tide.id));
        }
        store.put({tideIds:ids},key);
      };
      transaction.oncomplete = () => {
        if (fromLocal && localStorage.getItem(key) === legacy) localStorage.removeItem(key);
        resolve(ids);
      };
      transaction.onabort = () => reject(transaction.error || new Error('Could not migrate saved Tides.'));
    });
  }

  async function readTide(key, id) {
    await (writes.get(key) || Promise.resolve()).catch(() => {});
    const stored = await getRecord(tideKey(key,id));
    if (stored !== undefined) return stored;
    const ids = await readTideIds(key);
    return ids.includes(id) ? getRecord(tideKey(key,id)) : undefined;
  }

  async function readTideOverview(key) {
    try {
      await readTideIds(key);
      const transaction = await startTransaction('readonly');
      return await new Promise((resolve, reject) => {
        const results = [];
        const store = transaction.objectStore('accounts');
        const header = store.get(key);
        let ids;
        // Sequential reads allow the original payload for each previous Tide to be released.
        let index = 0;
        const next = () => {
          if (index === ids.length) return;
          const request = store.get(tideKey(key,ids[index++]));
          request.onsuccess = () => {
            if (!request.result) {
              transaction.abort();
              return;
            }
            results.push(toTideOverview(request.result));
            next();
          };
        };
        header.onsuccess = () => {
          ids = header.result?.tideIds || [];
          next();
        };
        transaction.oncomplete = () => {
          mirror(key,results);
          resolve(results);
        };
        transaction.onabort = () => reject(transaction.error || new Error('Could not open saved Tides.'));
      });
    } catch (error) {
      const recovered = readRecovery(key);
      if (recovered) error.recoveredSessions = recovered;
      throw error;
    }
  }

  function readCollection(store,key,onRead){
    const request=store.get(key);
    request.onsuccess=()=>{
      const ids=request.result?.tideIds;
      if(!Array.isArray(ids)){onRead(request.result,null);return;}
      if(!ids.length){onRead([],ids);return;}
      const items=new Array(ids.length);
      let pending=ids.length;
      ids.forEach((id,index)=>{
        const tide=store.get(tideKey(key,id));
        tide.onsuccess=()=>{
          if(!tide.result){store.transaction.abort();return;}
          items[index]=tide.result;
          if(--pending===0)onRead(items,ids);
        };
      });
    };
  }

  function putTides(store,key,tides,previousIds,changedIds){
    // Store each Tide independently so the browser's per-record limit does not cap the library.
    const ids=tides.map(tide=>tide.id);
    const next=new Set(ids);
    for(const id of previousIds||[])if(!next.has(id))store.delete(tideKey(key,id));
    for(const tide of tides){
      if(!previousIds || !changedIds || changedIds.has(tide.id))store.put(tide,tideKey(key,tide.id));
    }
    store.put({tideIds:ids},key);
  }

  function putTideOverviews(store, key, tides, previousIds, ids, fail) {
    const nextIds = new Set(ids);
    for (const id of previousIds) if (!nextIds.has(id)) store.delete(tideKey(key,id));
    let index = 0;
    function next() {
      try {
        while (index < tides.length) {
          const tide = tides[index++];
          const recordKey = tideKey(key,tide.id);
          if (!isTideOverview(tide)) {
            store.put(tide,recordKey);
            continue;
          }
          if (!previousIds.includes(tide.id)) throw new Error('Open this Tide before saving changes to it.');
          const metadata = tideMetadata(tide);
          const original = JSON.parse(tide.__lakeOverviewMetadata || '{}');
          const keys = new Set([...Object.keys(original), ...Object.keys(metadata)]);
          const changes = [...keys].filter(field => JSON.stringify(original[field]) !== JSON.stringify(metadata[field]));
          if (!changes.length) continue;
          const request = store.get(recordKey);
          request.onsuccess = () => {
            try {
              const current = request.result;
              if (!current) throw new Error('This Tide changed in another tab. Try again.');
              for (const field of changes) {
                if (Object.hasOwn(metadata,field)) current[field] = metadata[field];
                else delete current[field];
              }
              store.put(current,recordKey);
              next();
            } catch (error) { fail(error); }
          };
          return;
        }
        store.put({tideIds:ids},key);
      } catch (error) { fail(error); }
    }
    next();
  }

  async function transact(key, value, mode, expectedGeneration, removedTides) {
    const transaction = await startTransaction(mode);
    if (expectedGeneration !== undefined && expectedGeneration !== storageGeneration) {
      transaction.abort();
      throw new Error('Browser storage was reset during sync. Sync will retry with fresh data.');
    }
    return new Promise((resolve, reject) => {
      const store = transaction.objectStore('accounts');
      let result, failure;
      if(mode==='readonly')readCollection(store,key,items=>{result=items;});
      else if (isTideKey(key)) {
        const previous=store.get(key);
        previous.onsuccess=()=>{
          const previousIds = previous.result?.tideIds || [];
          if (!removedTides && !value.some(isTideOverview)) {
            putTides(store,key,value,previous.result?.tideIds);
            return;
          }
          if (removedTides && previous.result !== undefined && !Array.isArray(previous.result.tideIds)) {
            failure = new Error('Could not open saved Tides for this change. Try again.');
            transaction.abort();
            return;
          }
          const updatedIds = value.map(tide => tide.id);
          const ids = removedTides ? [...new Set([...updatedIds, ...previousIds.filter(id => !removedTides.has(id))])] : updatedIds;
          result = ids;
          putTideOverviews(store,key,value,previousIds,ids,error => {
            failure = error;
            transaction.abort();
          });
        };
      }else store.put(value,key);
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(failure || transaction.error || new Error('Storage was interrupted.'));
    });
  }

  async function stagePackage(file, owner) {
    const id = crypto.randomUUID();
    const key = stagedTransferKey(owner);
    const transaction = await startTransaction('readwrite');
    await new Promise((resolve, reject) => {
      transaction.objectStore('accounts').put({ id, file, owner, expires: Date.now() + 15 * 60 * 1000 }, key);
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error || new Error('Could not stage the Lake package on this device.'));
    });
    return id;
  }

  async function takePackage(id, owner) {
    const key = stagedTransferKey(owner);
    const transaction = await startTransaction('readwrite');
    return new Promise((resolve, reject) => {
      const store = transaction.objectStore('accounts');
      const request = store.get(key);
      let file;
      request.onsuccess = () => {
        const pending = request.result;
        if (!pending || pending.owner !== owner) return;
        if (pending.id === id && pending.expires > Date.now()) file = pending.file;
        if (pending.id === id || pending.expires <= Date.now()) store.delete(key);
      };
      transaction.oncomplete = () => resolve(file);
      transaction.onabort = () => reject(transaction.error || new Error('Could not open the staged Lake package.'));
    });
  }

  function write(key, sessions, { removeTideIds } = {}) {
    const snapshot = structuredClone(sessions);
    const removedTides = removeTideIds && new Set(removeTideIds);
    const pending = (writes.get(key) || Promise.resolve()).catch(() => {}).then(() =>
      transact(key, snapshot, 'readwrite', undefined, removedTides)).then(ids => {
      if (removedTides && ids) mirrorTideChanges(key,ids,snapshot);
      else mirror(key, snapshot);
      document.dispatchEvent(new Event('lake-data-saved'));
    });
    writes.set(key, pending);
    return pending.finally(() => { if (writes.get(key) === pending) writes.delete(key); });
  }

  async function read(key) {
    await (writes.get(key) || Promise.resolve()).catch(() => {});
    let stored;
    try{stored=await transact(key,undefined,'readonly');}
    catch(error){
      const recovered=readRecovery(key);
      if(recovered)error.recoveredSessions=recovered;
      throw error;
    }
    if(stored===undefined){
      const recovered=readRecovery(key);
      if(recovered){
        try{await write(key,recovered);}
        catch(error){error.recoveredSessions=recovered;throw error;}
        stored=recovered;
      }
    }
    if(Array.isArray(stored))mirror(key,stored);
    const legacy = localStorage.getItem(key);
    if (!legacy) return Array.isArray(stored) ? stored : [];
    let oldSessions;
    try { oldSessions = JSON.parse(legacy); }
    catch(error) {
      if (Array.isArray(stored)) return stored;
      throw error;
    }
    if (!Array.isArray(oldSessions)) throw new Error('Saved session history is not a list.');
    const merged = new Map(oldSessions.map(session => [session.id, session]));
    for (const session of stored || []) merged.set(session.id, session);
    const sessions = [...merged.values()].sort((a, b) => String(b.time).localeCompare(String(a.time)));
    // Remove the old copy only after the larger database has committed it.
    try { await write(key, sessions); }
    catch(error) { error.recoveredSessions = sessions; throw error; }
    localStorage.removeItem(key);
    return sessions;
  }

  function mirrorTideChanges(key, ids, changes) {
    const known = new Map((readRecovery(key) || []).map(tide => [tide.id,tide]));
    for (const tide of changes) known.set(tide.id,tide);
    if (ids.some(id => !known.has(id))) {
      try { localStorage.removeItem(key+':recovery-copy'); } catch {}
      return;
    }
    mirror(key,ids.map(id => known.get(id)));
  }

  async function upsert(key, session) {
    if (isTideOverview(session)) throw new Error('Open this Tide before saving changes to its Waves.');
    const snapshot=structuredClone(session);
    delete snapshot.portableImportId;
    await readTideIds(key);
    const transaction=await startTransaction('readwrite');
    return new Promise((resolve,reject)=>{
      const store=transaction.objectStore('accounts');
      const header = store.get(key);
      let ids;
      header.onsuccess = () => {
        ids = header.result?.tideIds || [];
        store.put(snapshot,tideKey(key,snapshot.id));
        if (!ids.includes(snapshot.id)) {
          ids = [snapshot.id,...ids];
          store.put({tideIds:ids},key);
        }
      };
      transaction.oncomplete=()=>{
        mirrorTideChanges(key,ids,[toTideOverview(snapshot)]);
        document.dispatchEvent(new Event('lake-data-saved'));
        resolve();
      };
      transaction.onabort=()=>reject(transaction.error || new Error('Chat save interrupted'));
    });
  }

  async function portableImport(key, incoming, undo=false){
    const tx=await startTransaction('readwrite');
    const journalKey=key+':portable';
    return new Promise((resolve,reject)=>{
      const store=tx.objectStore('accounts');
      const journal=store.get(journalKey);
      let result;
      readCollection(store,key,(stored,previousIds)=>{
        let sessions=Array.isArray(stored)?stored:readRecovery(key)||[];
        let packages=Array.isArray(journal.result)?journal.result:readRecovery(journalKey)||[];
        const changedIds=new Set();
        if(undo){
          const entry=packages.at(-1);
          if(!entry || Date.now()-entry.importedAt>30*86400000)return;
          sessions=sessions.filter(session=>session.portableImportId!==entry.id);
          packages=packages.slice(0,-1);
        }else{
          if(packages.some(entry=>entry.id===incoming.id))return;
          const ids=new Set(sessions.map(session=>session.id));
          const additions=incoming.sessions.filter(session=>!ids.has(session.id)).map(session=>({...session,portableImportId:incoming.id}));
          for(const session of additions)changedIds.add(session.id);
          sessions=[...sessions,...additions];
          const {sessions:ignored,...metadata}=incoming;
          packages=[...packages,{...metadata,importedAt:Date.now()}];
        }
        putTides(store,key,sessions,previousIds,changedIds);
        store.put(packages,journalKey);
        result={sessions,packages};
      });
      tx.oncomplete=()=>{
        if(result){mirror(key,result.sessions);mirror(journalKey,result.packages);document.dispatchEvent(new Event('lake-data-saved'));}
        resolve(result);
      };
      tx.onabort=()=>reject(tx.error || new Error('Import transaction interrupted'));
    });
  }

  async function mergeBackup(key, foldersKey, backup, cleanFolders, localProfile){
    const journalKey=key+':portable';
    // Read through legacy storage before merging the latest IndexedDB values in one transaction.
    await Promise.all([read(key),read(foldersKey),read(journalKey)]);
    const tx=await startTransaction('readwrite');
    return new Promise((resolve,reject)=>{
      const store=tx.objectStore('accounts');
      const folderRead=store.get(foldersKey);
      const journal=store.get(journalKey);
      let result, failure;
      const current=(request,name)=>request.result ?? readRecovery(name) ?? [];
      readCollection(store,key,(stored,previousIds)=>{
        try{
          const existing=stored ?? readRecovery(key) ?? [];
          const ids=new Set(existing.map(tide=>tide.id));
          const added=backup.conversations.filter(tide=>!ids.has(tide.id));
          const sessions=[...existing,...added.map(tide=>{
            const {portableImportId,...restored}=tide;
            return restored;
          })];
          const folders=cleanFolders([...current(folderRead,foldersKey),...(Array.isArray(backup.folders)?backup.folders:[])]);
          const packages=current(journal,journalKey);
          const bundle=backup.portable_profile;
          const seenProfiles=new Set(packages.flatMap(item=>item.profiles).map(record=>JSON.stringify([record.id,record.data])));
          if(localProfile)seenProfiles.add(JSON.stringify([localProfile.id,localProfile.data]));
          const profiles=bundle && !packages.some(item=>item.id===bundle.id)
            ? bundle.profiles.filter(record=>!seenProfiles.has(JSON.stringify([record.id,record.data]))) : [];
          if(profiles.length){
            packages.push({id:bundle.id,kind:'profile',profiles,importedAt:Date.now()});
            store.put(packages,journalKey);
          }
          if(added.length)putTides(store,key,sessions,previousIds,new Set(added.map(tide=>tide.id)));
          store.put(folders,foldersKey);
          result={sessions,folders,packages,added:added.length,kept:backup.conversations.length-added.length,profiles:profiles.length};
        }catch(error){failure=error;tx.abort();}
      });
      tx.oncomplete=()=>{
        mirror(key,result.sessions);
        mirror(foldersKey,result.folders);
        mirror(journalKey,result.packages);
        document.dispatchEvent(new Event('lake-data-saved'));
        resolve(result);
      };
      tx.onabort=()=>reject(failure || tx.error || new Error('Backup restore interrupted.'));
    });
  }

  function getStorageGeneration() { return storageGeneration; }
  function getSyncBase(key) { return transact([key, 'sync-base'], undefined, 'readonly'); }
  function saveSyncBase(key, base, generation) { return transact([key, 'sync-base'], base, 'readwrite', generation); }

  const recentSyncRecoveryRuns = 5;
  const syncRecoveryIndexKey = baseKey => [baseKey, 'sync-recovery-index'];
  const syncRecoveryTideKey = (baseKey, runId, tideId) => [baseKey, 'sync-recovery-tide', runId, tideId];

  function assertSyncRecoveryScope(key, baseKey) {
    const prefix = key + ':';
    if (typeof baseKey !== 'string' || !baseKey.startsWith(prefix) ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(baseKey.slice(prefix.length))) {
      throw new Error('Tide recovery belongs to a different Lake account.');
    }
  }

  function retainSyncRecovery(store, { baseKey, runId }, beforeImages, abort) {
    if (!runId || !beforeImages.length) return;
    const indexKey = syncRecoveryIndexKey(baseKey);
    const request = store.get(indexKey);
    request.onsuccess = () => {
      try {
        const index = request.result || [];
        const run = index.find(item => item.id === runId) || {id: runId, createdAt: new Date().toISOString(), tides: []};
        const retainedIds = new Set(run.tides.map(item => item.id));
        // Keep the first version seen for each Tide within this run.
        const additions = beforeImages.filter(({ tide }) => !retainedIds.has(tide.id));
        if (!additions.length) return;
        const runs = [run, ...index.filter(item => item.id !== runId)];
        for (const expired of runs.splice(recentSyncRecoveryRuns)) {
          for (const tide of expired.tides) store.delete(syncRecoveryTideKey(baseKey, expired.id, tide.id));
        }
        for (const { tide, action } of additions) {
          store.put(tide, syncRecoveryTideKey(baseKey, runId, tide.id));
          run.tides.push({id: tide.id, name: typeof tide.name === 'string' ? tide.name.slice(0, 160) : '',
            time: typeof tide.time === 'string' ? tide.time.slice(0, 64) : '', action});
        }
        store.put(runs, indexKey);
      } catch (error) { abort(error); }
    };
  }

  async function listSyncRecovery(baseKey) {
    return await getRecord(syncRecoveryIndexKey(baseKey)) || [];
  }

  async function readSyncRecoveryTide(baseKey, runId, tideId) {
    return await getRecord(syncRecoveryTideKey(baseKey, runId, tideId)) || null;
  }

  async function restoreSyncRecoveryTide(key, baseKey, runId, tideId, expectedGeneration) {
    assertSyncRecoveryScope(key, baseKey);
    await (writes.get(key) || Promise.resolve()).catch(() => {});
    const transaction = await startTransaction('readwrite');
    if (expectedGeneration !== undefined && expectedGeneration !== storageGeneration) {
      transaction.abort();
      throw new Error('Browser storage was reset. Reopen Tide recovery and try again.');
    }
    return new Promise((resolve, reject) => {
      const store = transaction.objectStore('accounts');
      const header = store.get(key);
      const snapshot = store.get(syncRecoveryTideKey(baseKey, runId, tideId));
      let pending = 2;
      let copy, ids, failure;
      function restore() {
        if (--pending) return;
        try {
          const stored = snapshot.result;
          if (!stored || stored.id !== tideId || !Array.isArray(stored.history) || isTideOverview(stored)) {
            throw new Error('This recovery copy is no longer available.');
          }
          if (header.result && !Array.isArray(header.result.tideIds)) {
            throw new Error('Saved Tides changed. Reopen Tide recovery and try again.');
          }
          const tideName = typeof stored.name === 'string' ? stored.name.trim() : '';
          copy = {...stored, id: 'session_recovered_' + crypto.randomUUID(), time: new Date().toISOString(),
            name: tideName ? tideName + ' (recovered)' : 'Recovered Tide', nameSource: 'manual'};
          delete copy.portableImportId;
          ids = [copy.id, ...(header.result?.tideIds || [])];
          store.add(copy, tideKey(key, copy.id));
          store.put({tideIds: ids}, key);
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      }
      header.onsuccess = snapshot.onsuccess = restore;
      transaction.oncomplete = () => {
        mirrorTideChanges(key, ids, [toTideOverview(copy)]);
        document.dispatchEvent(new Event('lake-data-saved'));
        resolve({id: copy.id, name: copy.name});
      };
      transaction.onabort = () => reject(failure || transaction.error || new Error('Recovery copy was not saved.'));
    });
  }

  async function applyTideSync(key, id, edit, baseKey, remoteHash, expectedGeneration, runId) {
    const next = edit.next === null ? null : JSON.parse(edit.next);
    if (edit.next !== null && (!next || next.id !== id || !Array.isArray(next.history) || isTideOverview(next))) {
      throw new Error('A synced Tide was invalid. Your local data was kept.');
    }
    if (runId) assertSyncRecoveryScope(key, baseKey);
    const transaction = await startTransaction('readwrite');
    if (expectedGeneration !== undefined && expectedGeneration !== storageGeneration) {
      transaction.abort();
      throw new Error('Browser storage was reset during sync. Sync will retry with fresh data.');
    }
    return new Promise((resolve,reject) => {
      const store = transaction.objectStore('accounts');
      const recordKey = tideKey(key,id);
      const checkpointKey = [baseKey,'sync-base'];
      const header = store.get(key);
      const previous = store.get(recordKey);
      const checkpoint = store.get(checkpointKey);
      let pending = 3;
      let ids, failure;
      const abort = error => { failure = error; transaction.abort(); };
      function apply() {
        if (--pending) return;
        try {
          // A legacy array needs to migrate through readTideIds before this bounded path changes it.
          if (header.result && !Array.isArray(header.result.tideIds)) {
            throw new Error('This device changed during sync. Changes will retry automatically.');
          }
          const original = previous.result === undefined ? null : JSON.stringify(previous.result);
          if (original !== edit.previous) throw new Error('This device changed during sync. Changes will retry automatically.');
          if (original !== null && original !== edit.next) {
            retainSyncRecovery(store, {baseKey, runId}, [{tide: previous.result, action: next === null ? 'deleted' : 'replaced'}], abort);
          }
          ids = header.result?.tideIds || [];
          if (next === null) {
            store.delete(recordKey);
            if (ids.includes(id)) {
              ids = ids.filter(item => item !== id);
              store.put({tideIds:ids},key);
            }
          } else {
            store.put(next,recordKey);
            if (!ids.includes(id)) {
              ids = [...ids,id];
              store.put({tideIds:ids},key);
            }
          }
          store.put({...(checkpoint.result || {}), ['tide:' + id]:remoteHash},checkpointKey);
        } catch (error) { abort(error); }
      }
      header.onsuccess = previous.onsuccess = checkpoint.onsuccess = apply;
      transaction.oncomplete = () => {
        const overview = next === null ? undefined : toTideOverview(next);
        mirrorTideChanges(key,ids,overview ? [overview] : []);
        resolve(overview);
      };
      transaction.onabort = () => reject(failure || transaction.error || new Error('Tide sync was interrupted.'));
    });
  }

  const crewMemoryRecordKey = key => [key, 'crew-memory'];

  function validCrewMemory(raw) {
    if (raw === null) return false;
    try { LakeMemoryAnchors.validate('crew', JSON.parse(raw)); return true; }
    catch { return false; }
  }

  function removeMigratedCrewMemory(key, raw) {
    if (typeof raw !== 'string') return;
    try { if (localStorage.getItem(key) === raw) localStorage.removeItem(key); }
    catch {}
  }

  async function readCrewMemory(key) {
    const stored = await transact(crewMemoryRecordKey(key), undefined, 'readonly');
    if (stored !== undefined) {
      removeMigratedCrewMemory(key, stored);
      return stored;
    }
    const legacy = localStorage.getItem(key);
    if (!validCrewMemory(legacy)) return legacy;
    return updateCrewMemory(key, storage => storage.getItem(key));
  }

  async function updateCrewMemory(key, change) {
    const tx = await startTransaction('readwrite');
    return new Promise((resolve, reject) => {
      const store = tx.objectStore('accounts');
      const recordKey = crewMemoryRecordKey(key);
      const request = store.get(recordKey);
      let result, failure, previousCopy, changed;
      request.onsuccess = () => {
        try {
          const stored = request.result;
          const original = stored === undefined ? localStorage.getItem(key) : stored;
          let next = original;
          const damaged = new Map();
          const recoveryPrefix = key + ':damaged:';
          result = change({
            getItem(name) {
              if (name === key) return next;
              if (damaged.has(name)) return damaged.get(name);
              return localStorage.getItem(name);
            },
            setItem(name, value) {
              if (name === key) next = value;
              else if (name.startsWith(recoveryPrefix)) damaged.set(name, value);
              else throw new Error('Unexpected Crew Memory storage key.');
            }
          });
          changed = next !== original || damaged.size > 0;
          const migrating = stored === undefined && validCrewMemory(original);
          if (changed || migrating) store.put(next, recordKey);
          for (const [name, raw] of damaged) store.put(raw, [key, 'crew-memory-recovery', name]);
          if (changed || migrating) previousCopy = original;
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => {
        removeMigratedCrewMemory(key, previousCopy);
        if (changed) document.dispatchEvent(new Event('lake-data-saved'));
        resolve(result);
      };
      tx.onabort = () => reject(failure || tx.error || new Error('Crew Memory could not be saved on this device.'));
    });
  }

  async function applySync(key, foldersKey, changes, crewMemoryKey, recovery = {}) {
    if (recovery.runId) assertSyncRecoveryScope(key, recovery.baseKey);
    const tx = await startTransaction('readwrite');
    if (recovery.expectedGeneration !== undefined && recovery.expectedGeneration !== storageGeneration) {
      tx.abort();
      throw new Error('Browser storage was reset during sync. Sync will retry with fresh data.');
    }
    return new Promise((resolve, reject) => {
      const store = tx.objectStore('accounts');
      const mirrors = new Map();
      let failure, previousCrewCopy;
      const abort = error => {
        failure = error;
        tx.abort();
      };
      const changed = () => abort(new Error('This device changed during sync. Changes will retry automatically.'));
      for (const [id, edit] of changes) {
        if (id === 'value:crewMemoryV1' && crewMemoryKey) {
          const recordKey = crewMemoryRecordKey(crewMemoryKey);
          const request = store.get(recordKey);
          request.onsuccess = () => {
            try {
              const previous = request.result === undefined ? localStorage.getItem(crewMemoryKey) : request.result;
              if (previous !== edit.previous) return changed();
              // A stored null shadows an old localStorage copy after a synced deletion.
              store.put(edit.next, recordKey);
              if (validCrewMemory(previous)) previousCrewCopy = previous;
            } catch (error) {
              failure = error;
              tx.abort();
            }
          };
          continue;
        }
        if (id !== 'folders' && id !== 'portable') continue;
        const name = id === 'folders' ? foldersKey : key + ':portable';
        const request = store.get(name);
        request.onsuccess = () => {
          const previous = request.result || [];
          const original = previous.length ? JSON.stringify(previous) : null;
          if (original !== edit.previous) return changed();
          const next = edit.next === null ? [] : JSON.parse(edit.next);
          store.put(next, name);
          mirrors.set(name, next);
        };
      }
      const tides = [...changes].filter(([id]) => id.startsWith('tide:'));
      if (tides.length) readCollection(store, key, (stored, previousIds) => {
        try {
          const items = new Map((stored || []).map(item => [item.id, item]));
          const beforeImages = [];
          for (const [ref, edit] of tides) {
            const id = ref.slice(5);
            const prior = items.get(id);
            const original = prior ? JSON.stringify(prior) : null;
            if (original !== edit.previous) return changed();
            if (prior && original !== edit.next) {
              beforeImages.push({tide: prior, action: edit.next === null ? 'deleted' : 'replaced'});
            }
            if (edit.next === null) items.delete(id);
            else items.set(id, JSON.parse(edit.next));
          }
          retainSyncRecovery(store, recovery, beforeImages, abort);
          const next = [...items.values()].sort((a, b) => String(b.time).localeCompare(String(a.time)));
          putTides(store, key, next, previousIds, new Set(tides.map(([id]) => id.slice(5))));
          mirrors.set(key, next);
        } catch (error) { abort(error); }
      });
      tx.oncomplete = () => {
        removeMigratedCrewMemory(crewMemoryKey, previousCrewCopy);
        for (const [name, value] of mirrors) mirror(name, value);
        resolve();
      };
      tx.onabort = () => reject(failure || tx.error || new Error('Lake sync was interrupted.'));
    });
  }

  async function visualWorkspace(owner, versions) {
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(owner)) throw new Error('Sign in to save image versions.');
    const key = ['visual-workspace', owner];
    const tx = await startTransaction(versions === undefined ? 'readonly' : 'readwrite');
    return new Promise((resolve, reject) => {
      const store = tx.objectStore('accounts');
      let existing;
      if (versions === undefined) {
        const request = store.get(key);
        request.onsuccess = () => { existing = request.result; };
      } else if (versions.length) store.put({ schemaVersion: 1, versions }, key);
      else store.delete(key);
      tx.oncomplete = () => resolve(existing?.schemaVersion === 1 ? existing.versions : []);
      tx.onabort = () => reject(tx.error || new Error('Visual workspace storage was interrupted.'));
    });
  }

  window.LakeSessionStore = { read, write, upsert, readTideIds, readTide, readTideOverview, toTideOverview, isTideOverview,
    portableImport, mergeBackup, stagePackage, takePackage, getStorageGeneration, getSyncBase, saveSyncBase,
    listSyncRecovery, readSyncRecoveryTide, restoreSyncRecoveryTide,
    readCrewMemory, updateCrewMemory, applySync, applyTideSync, visualWorkspace };
})();
