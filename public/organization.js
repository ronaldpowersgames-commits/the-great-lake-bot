(function(root) {
  const crewRelationships = typeof module !== 'undefined' && module.exports ? require('./crew-relationships') : root.LakeCrewRelationships;
  const crewProfileLinks = typeof module !== 'undefined' && module.exports ? require('./crew-profile-links') : root.LakeCrewProfileLinks;
  function messageTitle(history) {
    const text=(history || []).find(message=>message.role==='user')?.content;
    return text ? text.slice(0,40)+(text.length>40?'...':'') : 'New Session';
  }
  function transcriptTitle(history) {
    const file=(history || []).flatMap(message=>message.attachments || []).find(file=>/\.(txt|log)$/i.test(file.name) || /transcript/i.test(file.name));
    return file ? file.name.replace(/-part-\d+-of-\d+(?=\.[^.]+$)/i,'').replace(/\.[^.]+$/,'') : null;
  }
  function titleFor(existing,history) {
    const automatic=!existing?.name || existing.nameSource==='message' || existing.nameSource==='transcript' || existing.nameSource==='conversation' || (!existing.nameSource && existing.name===messageTitle(history));
    if(existing?.nameSource==='manual' || !automatic)return {name:existing.name,nameSource:existing.nameSource || 'manual'};
    const generated=(history || []).findLast(message=>message.role==='assistant' && typeof message.tideTitle==='string' && message.tideTitle.trim())?.tideTitle;
    if(generated)return {name:generated,nameSource:'conversation'};
    if(existing?.nameSource==='conversation')return {name:existing.name,nameSource:'conversation'};
    const title=transcriptTitle(history);
    return {name:title || messageTitle(history),nameSource:title?'transcript':'message'};
  }
  function canParent(id,parentId,folders) {
    const visited=new Set([id]);let current=parentId;
    while(current) {
      if(visited.has(current))return false;
      visited.add(current);
      const folder=folders.find(folder=>folder.id===current);
      if(!folder)return false;
      current=folder.parentId;
    }
    return true;
  }
  function cleanFolders(folders) {
    const seen=new Set();
    const clean=(Array.isArray(folders)?folders:[]).filter(folder=>folder && typeof folder.id==='string' && folder.id.trim() && typeof folder.name==='string' && folder.name.trim() && !seen.has(folder.id) && seen.add(folder.id)).map(folder=>({...folder,name:folder.name.trim(),parentId:folder.parentId || null,collapsed:Boolean(folder.collapsed)}));
    for(const folder of clean)if(!canParent(folder.id,folder.parentId,clean))folder.parentId=null;
    return clean;
  }
  function folderPath(id,folders) {
    const names=[];const visited=new Set();
    while(id && !visited.has(id)) {
      visited.add(id);const folder=folders.find(folder=>folder.id===id);
      if(!folder)break;
      names.unshift(folder.name);id=folder.parentId;
    }
    return names.join(' / ');
  }
  function isCrewPicture(value) {
    const prefix='data:image/jpeg;base64,';
    if(typeof value!=='string' || value.length>100*1024 || !value.startsWith(prefix))return false;
    const payload=value.slice(prefix.length);
    return payload.length>0 && payload.length%4===0 &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(payload);
  }
  function mergeCrew(target,source) {
    const normalize=value=>String(value||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim();
    const aliases=[];const seen=new Set([normalize(target.name)]);
    for(const alias of [target.nickname,source.name,source.nickname,source.codename].filter(Boolean).flatMap(value=>value.split(/[,;/|]+/)).map(value=>value.trim()).filter(Boolean)) {
      const key=normalize(alias);if(!seen.has(key)){seen.add(key);aliases.push(alias);}
    }
    const observations=[];const keys=new Set();
    for(const observation of [...(target.observations||[]),...(source.observations||[])]) {
      const key=JSON.stringify([observation.sessionId,observation.evidence,observation.note,observation.sources,observation.meetingDates,observation.sourceOffset]);
      if(!keys.has(key)){keys.add(key);observations.push(observation);}
    }
    const note=[source.role ? `Role recorded for ${source.name}: ${source.role}` : '',source.context].filter(Boolean).join('\n');
    const {picture:targetPicture,...targetProfile}=target;
    let picture=isCrewPicture(targetPicture)?targetPicture:'';
    if(!picture && !target.emoji && isCrewPicture(source.picture))picture=source.picture;
    const links = mergeCrewLinks(target, source);
    return {...targetProfile,...(picture?{picture}:{}),
      isSelf:target.isSelf===true || source.isSelf===true,role:target.role || source.role || '',
      organization:target.organization || source.organization || '',relationship:target.relationship || source.relationship || '',
      communicationStyle:target.communicationStyle || source.communicationStyle || '',nickname:aliases.join(', '),observations,
      ...links,
      context:[target.context,note?`Linked from ${source.name}:\n${note}`:''].filter(Boolean).join('\n\n'),
      mergedFrom:[...(target.mergedFrom||[]),{id:source.id,name:source.name,nickname:source.nickname,role:source.role,context:source.context,hidden:source.hidden},...(source.mergedFrom||[])]};
  }
  function mergeCrewLinks(target, source) {
    const array = value => Array.isArray(value) ? value : [];
    const result = {};
    if (target.groups !== undefined || source.groups !== undefined) {
      result.groups = crewRelationships.normalizeGroups([...array(target.groups), ...array(source.groups)]);
    }
    if (target.relationships !== undefined || source.relationships !== undefined) {
      result.relationships = crewRelationships.normalizeRelationships([...array(target.relationships), ...array(source.relationships)]);
    }
    if (target.profileLinks !== undefined || source.profileLinks !== undefined) {
      result.profileLinks = crewProfileLinks.mergeLinks(target.profileLinks, source.profileLinks);
    }
    return result;
  }
  function consolidateCrew(target,source) {
    const merged=mergeCrew(target,source);
    const {revisions,mergedFrom,picture,...prior}=source;
    const sourceVersion=isCrewPicture(picture)?{...prior,picture}:prior;
    const versions=[...(target.revisions||[]),...(revisions||[]),sourceVersion];
    const keepTargetPhoto=merged.picture && merged.picture===target.picture;
    return {...prior,...merged,
      codename:target.codename || source.codename || '',emoji:target.emoji || (keepTargetPhoto?'':source.emoji || ''),
      context:[...new Set([target.context,source.context].filter(Boolean))].join('\n\n'),
      revisions:[...new Map(versions.map(version=>[JSON.stringify(version),version])).values()]};
  }
  const api={messageTitle,transcriptTitle,titleFor,canParent,cleanFolders,folderPath,isCrewPicture,mergeCrew,consolidateCrew};
  if(typeof module!=='undefined' && module.exports)module.exports=api;
  else root.LakeOrganization=api;
})(typeof window==='undefined'?globalThis:window);
