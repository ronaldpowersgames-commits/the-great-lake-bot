# Mobile replies and Read Aloud

## Replies after leaving the screen

`sendWave` saves the outgoing Wave before the request. The reply currently reaches the Tide only when the sending page receives and saves it. A server job gives a suspended or discarded page a result it can retrieve when it returns. This design is ready for implementation.

1. Start with text-only Waves on verified accounts. Record a stable request ID and the Tide and user-message IDs locally before sending. Acknowledge the request after saving an encrypted job under the verified account. A repeated request with the same ID and content returns the existing status. A different request using that ID is rejected.
2. Use a durable queue with a worker that can keep running independently of Render's web service. Keep prompt and result data encrypted like the account vault. Put only the job ID in the queue. Claim work with a lease, save the result before acknowledging the queue message, and let the next worker recover an expired lease. Bound retries and remove expired job data. [Supabase Queues](https://supabase.com/docs/guides/queues) · [Render background workers](https://render.com/docs/background-workers) · [Render Free service limits](https://render.com/docs/free)
3. On return, reconnect with a verified account and fetch pending results using the saved IDs. Apply each reply once in a transaction against the latest local Tide. Verify the original Tide and account before inserting. If the Tide still exists but the original message was replaced, keep the result available separately for recovery. Guests and attachment-heavy requests can still use the existing request path. Stage large files in encrypted object storage before offering those requests on the queue.

Before a rollout, test closing and reopening the browser during a reply, a lost acknowledgement, two tabs retrieving the same reply, a worker restart during generation, a deleted or edited Tide, and logout before completion. Verify database storage headroom before turning the queue on.

## Read Aloud

**Background audio** prepares the unread part of the Wave as one audio file and plays it through the browser's media player. Play, pause and seek are available through the phone's media controls where supported. Ordinary **Speak** uses the device's voice. Test switching apps, locking and unlocking, interruption by a call, resuming, and stopping on a physical Android phone and iPhone. **Live Voice** uses a separate microphone and call experience. [Media Session](https://developer.mozilla.org/en-US/docs/Web/API/Media_Session_API) · [Audio Session](https://developer.mozilla.org/en-US/docs/Web/API/Audio_Session_API)
