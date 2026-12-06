# Project Confluence

Open **Depths → Settings → Connection Hub** in The Great Lake. Existing Waves, Tides, Captain’s Profile, Crew, audio, meetings and exports keep their existing entry points and storage.

The launch screen and Connection Hub use the same verified email session. Follow the sign-in link in the browser profile where you requested it. A verified email opens existing Lake data stored under that address on this device. Guest access and existing local profiles can still be used on this device. Queued inbound email is available only to the verified Lake account matching the sender address.

### Passkey sign-in

Enable **Authentication → Passkeys** in the Lake project’s Supabase dashboard. Enter **The Great Lake** as the relying-party display name, the hostname from `APP_ORIGIN` as the relying-party ID, and `APP_ORIGIN` itself as an allowed origin. For the Render URL, the ID is `the-great-lake-bot.onrender.com` and the origin is `https://the-great-lake-bot.onrender.com`. Set `LAKE_PASSKEYS_ENABLED=1` on the Lake server after the provider is configured. Choose the intended permanent hostname before enrolling users because a passkey is tied to its relying party. [Supabase passkey setup](https://supabase.com/docs/guides/auth/passkeys)

Sign in with email once and choose **Settings → Passkeys → Add a passkey**. On the next visit, select **Sign in with a passkey**. The device handles face unlock, fingerprint, PIN, or security key prompts. Email links remain available for recovery and browsers without WebAuthn support.

### Account sync

In **Depths → Backup & Data**, choose **Turn on account sync** once. Verified sign-ins on other devices automatically load that account’s Tides, saved attachments, folders, Crew, Captain’s Profile and supported preferences. The app checks at launch, while open, when revisiting the tab, and after local saves. The device keeps its copy while offline. Use **Sync now** to check immediately or pause this device without removing its files or stopping other devices. New Tides and edits made in one place sync to the account normally. If a Tide changes in two places, The Lake uses the account version automatically. For other conflicts, choose the version to keep in the sync panel.

Open **Sync recovery** in the same panel to find the five most recent sync runs that replaced or removed a Tide on this device. Each entry keeps the earlier Tide with its saved attachments. Preview the earlier messages, then choose **Restore as new Tide** to keep an independent copy in Past Tides. The new Tide follows your normal account sync settings. Recovery history is specific to the account and browser on this device and starts with incoming changes after you update The Lake.

Saved Lake data passes through the Lake server and is encrypted before storage in the account’s Supabase vault. The server holds the encryption key. Sync covers saved data in the main Lake app. Unsent drafts, device-specific settings, connector credentials, and Meeting Studio recordings stay outside the sync copy. Lake packages remain available as independent backups.

## Enable a Lake deployment

1. In the Lake’s Supabase project, run [the Confluence SQL](../supabase/confluence.sql). Configure Email Auth and allow the exact Lake callback, such as https://the-great-lake-bot.onrender.com/account/callback. The default Supabase sender has recipient and rate limits. Use an authorized test address or configure SMTP.
2. On Render set APP_ORIGIN to the exact HTTPS origin without a trailing slash. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, CONFLUENCE_SUPABASE_SECRET and CONFLUENCE_ENCRYPTION_KEY. The Supabase secret is a server-only secret API key or legacy service-role key. Generate the encryption key with the command below and keep it with the deployment secrets. Back it up before storing any connections. Existing rows require the same key to decrypt.
3. Register the providers you want to connect using the instructions below, then set their client IDs and secrets. Open **Lake SOURCE → Connect accounts**, sign in, and authorize one account per provider. Run **Test connection** and then a known historical query for each.
4. Keep the account and connector secrets separate for each deployment. Preview callback URLs must correspond to that preview’s APP_ORIGIN.

### Lake-branded sign-in email

In Supabase Authentication → Emails, configure custom SMTP using your mail provider’s SMTP host, port, login and password. Set the sender name to **The Great Lake Bot** and the sender address to an address your provider has verified. Verify the sending domain in the provider’s DNS settings if required. Update the **Confirm sign up** and **Magic link or OTP** templates to say The Great Lake Bot and preserve the existing confirmation URL. Disable link tracking for authentication messages.

The browser proof lives in the profile where you requested the email. If your inbox is in another Chrome profile, copy the newest sign-in link into the profile that requested it. Supabase's default sender has two deliveries per project per hour and only sends to authorized team addresses.

- [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [Email templates](https://supabase.com/docs/guides/auth/auth-email-templates)

Generate a 32-byte token or key with:

    node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"

### Slack

Create a Slack app using the OAuth authorization code flow. Register APP_ORIGIN + /connections/oauth/slack/callback. Add these **user** scopes: search:read, channels:history, groups:history, im:history and mpim:history. Configure SLACK_CLIENT_ID and SLACK_CLIENT_SECRET. An administrator may need to approve the app. Access depends on the connecting user’s workspace and the conversation type. Look up a historical phrase, open its thread and follow the pagination when available.

The implementation uses the Slack Web API search.messages and conversations.replies. This is an on-demand user-token route for a registered Slack app. The Real-time Search API offers granular search permissions, and Slack MCP offers a distinct installation and tool surface. These routes were evaluated for later adapters. Slack may impose distribution-specific limits on thread retrieval.

- [Installing via Slack OAuth](https://docs.slack.dev/authentication/installing-with-oauth/)
- [Message search](https://docs.slack.dev/reference/methods/search.messages/)
- [Thread retrieval](https://docs.slack.dev/reference/methods/conversations.replies/)
- [Real-time Search API](https://docs.slack.dev/apis/web-api/real-time-search-api/)
- [Slack MCP](https://docs.slack.dev/ai/slack-mcp-server/)

### Gmail

Enable the Gmail API in Google Cloud. Configure the OAuth consent screen and a Web application client. Register APP_ORIGIN + /connections/oauth/gmail/callback and add an authorized test user if the app is in Testing. Configure GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET. The adapter requests gmail.readonly for server-side message search, thread detail, labels and attachment downloads up to 5 MB. A Google app in external Testing ordinarily receives Gmail refresh tokens that expire after seven days.

Complete the applicable Google verification and review the Limited Use, hosting and processor requirements before broad rollout. Enable CONFLUENCE_GMAIL_SYNTHESIS=true only after confirming the intended processing is approved. Search, thread retrieval and downloads work with this value unset. Publishing a public OAuth app also requires the deployment’s privacy disclosures. The Gmail MCP transport has separate authorization/configuration and has not been activated for the Lake.

- [Google web-server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Gmail search](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list)
- [Gmail attachments](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages.attachments/get)
- [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy)
- [Gmail MCP setup](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server)

### Microsoft Teams

Register a Web app in Microsoft Entra with the exact redirect URI `APP_ORIGIN` plus `/connections/oauth/teams/callback`. Add Microsoft Graph delegated permissions `Chat.Read` and `User.Read`. Set `TEAMS_CLIENT_ID` and `TEAMS_CLIENT_SECRET` as server secrets in Render. For a single-tenant registration, set `TEAMS_TENANT_ID` to the directory ID. Leave it blank for a multitenant registration that accepts work and school accounts. Your organization’s consent policy may require an administrator to approve the app.

The connector uses Microsoft Graph to search available Teams messages, list recent chat previews and page through conversations. Microsoft controls which messages the account can see. Disconnect removes the Lake’s stored grant. Use the Microsoft account or organization’s app settings to withdraw the provider grant as well. Enable `CONFLUENCE_TEAMS_SYNTHESIS=true` only if the organization permits excerpts to be sent to the configured model provider for analysis.

- [Microsoft OAuth authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)
- [Microsoft Graph Teams message search](https://learn.microsoft.com/en-us/graph/search-concept-chat-messages)
- [Microsoft Graph chat messages](https://learn.microsoft.com/en-us/graph/api/chat-list-messages)

### Instagram and Facebook

- **Instagram Professional.** Configure Business Login for Instagram in a Meta app, register APP_ORIGIN + /connections/oauth/instagram/callback, and set INSTAGRAM_CLIENT_ID and INSTAGRAM_CLIENT_SECRET to the Instagram app credentials. Grant instagram_business_basic to browse and search available media captions. To also browse available conversations and read threads, enable the applicable Meta messaging setup and grant instagram_business_manage_messages, then set INSTAGRAM_ENABLE_INBOX=true.
- **Facebook Page.** Register APP_ORIGIN + /connections/oauth/facebook/callback on a dedicated Facebook Login for Business app, create a configuration that returns a User token with pages_show_list and pages_read_engagement, and set FACEBOOK_CLIENT_ID, FACEBOOK_CLIENT_SECRET, FACEBOOK_LOGIN_CONFIG_ID and FACEBOOK_PAGE_ID. The authorizing user must manage the configured Page. For Page inbox access, add pages_manage_metadata and pages_messaging to the configuration, set FACEBOOK_ENABLE_INBOX=true, and authorize with the Page’s messaging permission. Disconnect attempts to revoke authorization for the dedicated Facebook app.

Meta controls eligibility and App Review. Both connectors read only available data from the authorized asset. Search matches captions or post text on the retrieved pages. Inbox reads are on demand and can have provider history limits. The app never sends or publishes on Meta, and Meta connector results are excluded from automatic model synthesis. Disconnect Instagram in the Hub to delete local credentials and remove the app authorization in Instagram if provider revocation is still needed.

- [Instagram login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login)
- [Instagram conversations](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/conversations-api)
- [Facebook Page posts](https://developers.facebook.com/docs/graph-api/reference/page/published_posts/)
- [Facebook Page conversations](https://developers.facebook.com/docs/graph-api/reference/page/conversations)

### Personal message exports

In Meta Accounts Center, select **Your information and permissions → Export your information**, then choose **Messages** and **JSON**. Extract the downloaded ZIP and open **Lake SOURCE → Import message exports**. Choose one or more conversation JSON files such as `message_1.json`. Add more parts to the current preview if the export splits one conversation across files. Use Messenger’s **Download message storage data** for encrypted conversations available in Secure Storage.

Search by conversation, sender, date or message text. **Use selected in a Tide** attaches an unsent text transcript under your signed-in Lake account. It includes the sender, timestamp, filename and entry number. Export files are parsed locally. Media entries appear as descriptions, and the browser does not fetch them. Selected text follows ordinary Tide handling if you send the draft.

- [Export your information from Accounts Center](https://www.facebook.com/help/230304858213063)
- [Download Messenger Secure Storage data](https://www.facebook.com/help/messenger-app/677912386869109)

### Additional candidates

Outlook Mail and additional Google Workspace services require their own delegated scopes and adapters. Personal WhatsApp has a browser-local text-export workflow. Meta’s WhatsApp Business Platform is a distinct business messaging integration. Android SMS/MMS permissions are subject to the device and Google Play requirements, and RCS access depends on the device and messaging platform. Apple Messages extensions run in the supported Messages app context.

- [Microsoft Graph](https://learn.microsoft.com/en-us/graph/)
- [Google Drive API](https://developers.google.com/workspace/drive/api/guides/about-sdk)
- [Google Calendar API](https://developers.google.com/workspace/calendar/api/guides/overview)
- [Google People API](https://developers.google.com/people)
- [WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/)
- [Android default handlers](https://developer.android.com/guide/topics/permissions/default-handlers)
- [Apple Messages](https://developer.apple.com/documentation/messages)

## Investigation and retention

Enter terms and applicable date operators for each participating provider, then enter the question to answer. The initial investigation examines up to two pages per selected source and can include the first page of a matching thread. The coverage panel reports the accounts, pages, continuation and errors. Expand relevant threads or search result pages individually. Evidence links open the originating record when available. Gmail uses plain-text excerpts or the provider snippet for HTML-only email. Downloaded attachments go directly to the requesting browser.

Optional synthesis sends the question and up to 24 bounded, numbered excerpts from the selected sources to the configured OpenAI API. The retrieval UI works independently of model analysis. Source content enters the model as quoted data and the synthesis request has no tools or outbound action permissions. Imported WhatsApp exports are parsed and searched in memory in the current browser tab.

The Lake retains encrypted OAuth credentials while connected. Disconnect deletes local credentials and attempts provider revocation. Check the reported result to confirm provider revocation. Activity history records operation, scope, time, outcome and whether information was shared or retained. It omits queries, excerpts and tokens. The current deployment retains activity records until the owning Lake account is deleted or the deployment operator removes records. SOURCE records are retained separately and support review and removal. Confluence does not migrate existing browser storage to cloud accounts.

The Connection Hub’s **Import a Lake package** picker transfers the selected file into the same browser profile’s existing restore flow. It supports unified ZIPs, full backup JSON and portable .lake files. The selected package is held temporarily in browser storage until the local Lake opens it for review. It is not sent to the server or synced to other devices.

## SOURCE protocol version 1

See [the Lake-side protocol](./source-protocol.md). Live pairing requires a deployed SOURCE counterpart on that contract. The portable JavaScript adapter module in confluence/providers.js accepts injected configuration and a fetch implementation. SOURCE can reuse it independently with its own authorization, account and token storage.

## Validation

Run npm test. The Confluence HTTP integration suite runs the real Lake routers and encrypted vault against simulated OAuth providers, Supabase PostgREST and a simulated SOURCE peer. The optional Chrome smoke test uses the running Lake and local fixtures. Set LAKE_PLAYWRIGHT_PATH or install Playwright in your test environment and run node tests/confluence-browser.cjs with LAKE_TEST_URL pointing to your test server.

Before enabling live credentials, use a preview or isolated pilot. Validate sign-in after a redirect, one historical Slack and Gmail query, both thread paths, Gmail attachment download, and pause/revocation. Check both directions against a deployed SOURCE peer before reporting the integration as operational. Scheduled jobs, background monitoring, outbound messages, model-directed tool execution, incremental sync, identity resolution across providers and a general MCP transport are outside this implementation.
