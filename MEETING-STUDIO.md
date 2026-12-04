# Meeting Studio companion tool

The settings menu now links to `/meeting-studio/`, beside Transcript Splitter.
File playback and editing run in the visitor's browser. IndexedDB keeps editable projects on that browser's origin. Downloads provide portable backups.

With live audio enabled, signed-in users can open **Live transcription** and explicitly authorize streaming from one microphone to the OpenAI transcription service. The capture retains transcript text, timing, pauses and interruptions. Optional local recovery stores captions under the signed-in account on the same browser. Crew and guest names are available as label choices for the editor. All live speech starts with an unknown speaker label. For follow-up work, **Find actions in reviewed turns** stages excerpts for review in the Action Center.

The standalone local processor is separate from the Lake's cloud-hosted server. It listens only on 127.0.0.1, accepts only its own page's Origin, and holds the model-download token in memory. Open its local page to run transcription. Do not put the processor or its `.data`, `.runtime`, or `.venv` directories on the hosted Lake server.

Local project on Ronald's computer:
`C:\Users\ronpo\.codex\visualizations\2026\11\02\01a19e65-8c89-7de2-98cd-66a07b163e2e\meeting-studio`

Run `Start-Meeting-Studio.cmd` there. Local tools have been installed. Accept the pyannote Community-1 model access conditions in the user's own Hugging Face account, then enter a read token in **Process locally → One-time model access**. Recordings are processed locally; downloading model files requires internet access.

The Lake export produces a ZIP with parts of up to 29,000 characters. Use one part per request, leaving approximately 1,000 characters for the question. This does not change the Lake's existing 30,000-character total request limit.

The editor supports recording playback, editable transcripts, speaker renaming and reassignment, split and merge, review flags, search and replace, undo and redo, local autosave, and TXT, Markdown, DOCX, PDF, CSV, JSON, SRT, VTT, and Lake ZIP exports. A separate local worker combines a whole-recording speaker pass with checkpointed transcription chunks. Recognition accuracy and 90-minute runtime still need benchmarks on representative meetings. Live diarization, multiple audio tracks, video evidence, and enrolled speaker verification remain future work.
