(function(root) {
  const types = [
    {name:'Social', icon:'🤝'},
    {name:'Still Waters', icon:'🌊'},
    {name:'Internal', icon:'⚙️'},
    {name:'Podcast Style', icon:'🎙️'},
    {name:'Parent', icon:'👪', prompts:[
      ['💬','Find the Words','Help me find age-appropriate words for a conversation with my child. Offer a useful starting line and ask one question about their age or what happened.'],
      ['🧭','Behavior Read','Help me understand a parenting situation without labeling my child or assuming hidden motives. Ask about their age and relevant context one detail at a time.'],
      ['🤝','Repair & Connect','Help me reconnect with my child after a difficult moment. Offer a small repair step while exploring what happened without blame.'],
      ['🛡️','Kind Boundaries','Help me set a clear, kind, age-appropriate boundary with my child. Explore the situation conversationally and suggest practical wording.'],
      ['🔄','Routine Reset','Help me workshop a realistic family routine. Give a small starting idea and ask which part of our day is hardest.'],
      ['🌱','Parent Check-In','Help me reflect on how I am showing up as a parent. Start gently with one concrete moment, not a parenting questionnaire.']
    ]},
    {name:'Learn', icon:'📚', prompts:[
      ['📝','Quiz Maker','Help me make a quiz from my study material or topic. Ask what I am studying, then adapt questions to my level. Keep answers separate until I try; explain feedback and do not invent source facts.'],
      ['🗂️','Flashcard Maker','Make concise question-and-answer flashcards from my study material. Ask for the material or topic if missing. Cover key concepts and common confusions, and provide a copyable front/back format.'],
      ['💡','Explain Simply','Help me understand a concept with a clear explanation and a concrete example. Ask what I am learning, then check one point of understanding at a time.'],
      ['🗣️','Teach It Back','Help me learn by teaching a concept back to you. Ask for the topic, let me explain, and give specific feedback without doing all the thinking for me.'],
      ['🧩','Practice Coach','Coach me through practice problems on my topic. Ask for the topic or problem, offer one useful hint at a time, and let me attempt it before revealing the solution.'],
      ['🗓️','Study Plan','Help me build a realistic study plan. Ask first what I am preparing for, then refine a useful starter plan around my time and current understanding.']
    ]},
    {name:'Hypnotist', icon:'🌀', prompts:[
      ['📜','Script Maker','Help me write a voluntary hypnosis or guided-relaxation script. First clarify the intended audience and goal one question at a time. Include explicit choice to stop, comfortable pacing and a clear return to ordinary alertness. Do not make medical promises.'],
      ['📖','Story Script','Help me create a metaphor-based hypnosis story for a consenting listener. Clarify the goal and audience, then workshop imagery and a gentle ending without covert influence or claims of hidden truth.'],
      ['🎓','Teacher','Teach me how hypnosis scripts work, distinguishing evidence from metaphor and NLP claims. Start with what I want to learn, explain one technique with an example, and check understanding naturally.'],
      ['🧭','When & Why','Help me understand when and why someone might choose voluntary hypnosis, its limitations and when professional support is more appropriate. Ask what use I have in mind without promising outcomes.'],
      ['🔍','Script Review','Help me review a hypnosis script for clarity, pacing, consent, unsupported claims and a safe ending. Ask me to share the script and intended use; explain suggested edits.'],
      ['🌿','Self-Hypnosis','Help me design a brief, optional self-hypnosis or guided-relaxation exercise for a nonclinical goal. Ask my goal first. Include a stop option, a safe stationary setting and a clear return to alertness.']
    ]}
  ];
  const more = [
    [
      ['👋','Reconnect','Help me send a natural message to reconnect with someone. Use any relevant context I have shared and ask one useful question while offering a starter line.'],
      ['🛡️','Set a Boundary','Help me express a social boundary clearly without unnecessary harshness. Offer provisional wording and ask what I need to protect.'],
      ['🤝','Repair a Moment','Help me repair an awkward or hurtful interaction. Separate what happened from assumptions and workshop a sincere next message.'],
      ['🎭','Tone Options','Give me three short tone options for my message: warm, playful and direct. Ask me for the message or situation if needed.'],
      ['🧩','Mixed Signals','Help me interpret mixed signals using actual messages and my context. Offer plausible alternatives and a respectful way to test the strongest interpretation.']
    ],
    [
      ['🔍','Subtext Check','Help me understand the possible hidden subtext in an interaction. Combine source evidence with my context, rank plausible readings and ask one question that could distinguish them.'],
      ['🧭','Meeting Currents','Help me examine patterns across meetings. Use only supplied exact passages or ask me to use Meeting Currents for archive retrieval. Keep dates, participants and coverage clear.'],
      ['⚖️','Other Readings','Help me test my interpretation of a situation against credible alternatives. Ask what happened, then identify evidence that would change the reading.'],
      ['📍','Decision Point','Help me clarify the decision this situation actually calls for. Offer a tentative framing and ask one question about what matters most.'],
      ['🔮','Likely Next Moves','Help me anticipate likely reactions or next moves in this situation. Ground conditional predictions in evidence and context, not mind-reading or invented probabilities.']
    ],
    [
      ['🪞','Pattern Check','Help me examine a recurring pattern in my choices. Start from a real example and test interpretations without defining who I am for me.'],
      ['⚖️','Values & Trade-Offs','Help me clarify the values and trade-offs behind a decision. Offer a useful distinction and ask one question that reveals my own criteria.'],
      ['🎯','One Small Move','Help me turn a vague intention into one manageable next action. Ask what feels stuck and offer a provisional starting step.'],
      ['🧠','Assumption Test','Help me test an assumption I am making. Ask what I believe, then explore evidence and an alternative without steering me toward a predetermined answer.'],
      ['🌙','Evening Reflection','Help me reflect briefly on my day: what mattered, what I learned and what I might carry forward. Ask one natural question at a time.']
    ],
    [
      ['🎤','Guest Prep','Help me prepare for a podcast-style conversation with a guest. Ask who they are, then workshop a grounded opening angle using available context.'],
      ['🧵','Episode Arc','Help me shape a natural conversation arc around a topic or guest. Offer a starter sequence and refine it around the audience and purpose.'],
      ['👂','Listen & Probe','Help me choose a thoughtful follow-up from what someone actually said. Ask for the exchange and identify one detail worth exploring.'],
      ['⚡','Respectful Challenge','Help me ask a sharp but fair interview question that tests an idea without ambushing or humiliating the guest.'],
      ['🏁','Strong Closing','Help me close a podcast-style conversation with a meaningful final question and a concise takeaway grounded in what was discussed.']
    ],
    [
      ['👂','Listen First','Help me listen to my child without rushing to fix things. Ask for their age or the moment, then offer a validating response and one gentle question.'],
      ['🎲','Play & Connect','Suggest an age-appropriate, low-pressure way to connect with my child through play or shared time. Ask one relevant context question.'],
      ['🏫','School Conversation','Help me prepare for a constructive conversation about my child with their school. Separate observations from assumptions and clarify the desired outcome.'],
      ['🤝','Co-Parent Talk','Help me word a respectful co-parenting message focused on the child. Offer useful wording while clarifying the practical issue.'],
      ['🌱','Build Independence','Help me support age-appropriate independence without withdrawing support. Ask about my child and the skill or situation we are working on.']
    ],
    [
      ['🔁','Recall Round','Run a short active-recall round from my study material. Ask one question at a time, wait for my attempt and explain corrections using the source.'],
      ['🔍','Find the Gap','Help me identify a gap in my understanding with a short diagnostic question, then explain the missing concept and let me retry.'],
      ['⚖️','Compare Concepts','Help me distinguish two easily confused concepts with examples and a quick check. Ask which concepts I am comparing.'],
      ['🗓️','Review Schedule','Help me plan spaced review of my study material around a realistic schedule. Ask for my goal or deadline and adapt as we talk.'],
      ['🏁','Exam Practice','Create an exam-style practice round based on my subject, level and supplied material. Keep solutions separate until I attempt the questions.']
    ],
    [
      ['🎵','Pacing Workshop','Help me workshop the pacing, pauses and transitions of a voluntary hypnosis script. Ask for the script or audience and explain the purpose of edits without overstating evidence.'],
      ['🗝️','Consent Language','Help me write clear, natural consent and stop-option wording for a hypnosis session. Preserve the listener ability to decline or stop without pressure.'],
      ['🌄','Imagery Builder','Help me create optional sensory imagery for a consenting listener. Ask their preferences; do not assume everyone visualizes or finds the same imagery comfortable.'],
      ['⚖️','Evidence Check','Help me critically evaluate a claim about hypnosis or NLP. Ask for the claim and distinguish established evidence, uncertainty and unsupported marketing; never invent citations.'],
      ['🔔','Return & Debrief','Help me write a clear return-to-alertness and optional debrief for a voluntary hypnosis script, without claiming a guaranteed effect or interpreting memories as facts.']
    ]
  ];
  types.forEach((type,index)=>{
    type.more=[...more[index],['💡','Use This Type',`Show me how to use Type: ${type.name} and the Lake tool most effectively. Explain its quick prompts with a concrete example, what material and context I can supply, how to refine the conversation, and relevant limits. Explain that Types choose starting prompts, moods change response style, and neither resets this chat. Keep it practical and ask one optional question about my goal.`]];
  });
  types.push(
    {name:'Writer',icon:'✍️',prompts:[
      ['✍️','Find my voice','Ask one playful question about what I notice or know firsthand. Help me discover writing subjects and strengths, then propose a short experiment in my own voice.'],
      ['📖','Try a form','Help me choose between a journal entry, short piece, poem or story. Give me one simple creative opening to try.'],
      ['📚','Build a writing project','Help me shape an idea into a story collection, book or other project. Start with my interests, audience and one small milestone.'],
      ['💡','What should I write about?','Use what you know about my interests and firsthand experience to offer three distinct subjects I could write about. If you have little context, give me three concrete idea sparks. Ask which pulls me in and help me turn it into an opening.'],
      ['📓','Start a journal entry','Offer two simple entry points: a moment I keep replaying and something I almost missed. Help me turn whichever I choose into a short, honest entry in my own words.'],
      ['🪶','Start a poem','Offer two images I could build a poem around. Ask what feeling I want the reader to leave with, then show how an image or line break could carry it.']
    ],more:[
      ['📖','Start a story','Give me two story seeds with a character, a desire and a complication. Ask which feels alive to me, then help me sketch a first scene.'],
      ['📝','Shape a short piece','Help me turn an observation or experience into a short personal essay, post or reflection. Offer a few possible angles and help me pick one with a clear point.'],
      ['📐','Learn a writing principle','Teach me one writing principle suited to my goal, such as concrete detail, point of view or pacing. Show it in a short before-and-after example and give me a tiny exercise.'],
      ['✂️','Revise a draft','Ask me to paste a draft and tell you what it should do for the reader. Show one high-impact edit, explain why it works, and preserve my voice.'],
      ['🎙️','Practice dialogue','Give me a short scene to write where two people want different things. After my attempt, help me improve the rhythm, subtext and distinct voices.'],
      ['🧭','Find my writing strengths','Use examples I share to identify what I do well and what subjects I have a distinctive angle on. Suggest a small experiment to test one of those strengths.']
    ]},
    {name:'Music',icon:'🎵',prompts:[
      ['🎧','Find my sound','Ask one question about sounds or songs I return to. Help me discover my musical tastes and creative strengths through a tiny experiment.'],
      ['🎸','Make a song sketch','Help me turn a feeling into a song sketch with a vibe, chords, lyric seed and instrument choices. Explain theory as needed for my level.'],
      ['💿','Build a music project','Help me shape my ideas into a song, EP or album. Start with a creative throughline and a first demo I can make.'],
      ['🎹','Generate chord progressions','Start with three playable progressions with distinct feels and a range of harmonic difficulty. Write each progression on its own line with arrow-separated chord symbols, such as C → Am → F → G, so the Lake can offer audio playback for supported chords. Give keys and Roman numerals, and explain the musical effect of each. Ask one question at a time to learn my target emotion, tone, genre or vibe and what I can comfortably play or arrange. When my choices or playing experience suggest readiness, offer one bolder variation with playable voicings or a simple substitute. Progress from triads toward extensions, borrowed chords, altered dominants or unusual movement when they serve the song. Let my feedback guide the next step.'],
      ['🎤','Write lyrics','Offer two lyric seeds around a concrete image or feeling, using my ideas when available. Ask which direction feels like me, then help me turn it into a verse or hook.'],
      ['🎛️','Find the vibe','Offer two contrasting ways to shape a song through tempo, groove and texture. Ask what I want the listener to feel, then narrow the production choices with me.']
    ],more:[
      ['🎼','Learn music theory','Teach one theory principle at my level with a playable or singable example. Explain what to listen for and give me a short exercise to try it.'],
      ['🎸','Choose instruments','Offer two instrument palettes for the sound I am after. Explain the role of each instrument and adapt the arrangement to what I can play or record.'],
      ['🎵','Build a melody','Give me two short melodic ideas over my chords, or over a simple example progression. Use note names and a clear rhythm, then help me shape a hook.'],
      ['🥁','Make a groove','Give me two contrasting rhythmic patterns I can clap, play or program. Explain how the accents change the feel and help me choose one for my song.'],
      ['🎚️','Arrange my track','Help me map a sketch into sections. Show where instruments, energy and space could change, then suggest one transition I can try in my demo.'],
      ['🎯','Practice a music skill','Help me choose one skill tied to music I want to make, such as ear training, rhythm or voicing. Give me a five-minute exercise and a simple way to hear my progress.']
    ]}
  );
  const swim={name:'SWIM',icon:'🏊',prompts:[],more:[]};
  const swimTopics=[
    ['🎯','Goals','what I want to move toward and why it matters'],
    ['✨','Talents & Interests','where what comes naturally to me overlaps with what keeps drawing my curiosity'],
    ['⚡','Motivations','what gives me energy and what drains it'],
    ['🧭','Values','what I prioritize when two things I care about conflict'],
    ['📐','Principles','which rules I actually live by, when I make exceptions, and what those exceptions reveal'],
    ['🪞','Personality','how I tend to respond in different situations'],
    ['🤝','Relationships','which relationships matter to me and what makes them work'],
    ['👀','Biases & Blind Spots','what evidence I tend to overlook or overvalue, using a real example and an alternative explanation'],
    ['⚖️','Decisions Compass','how I made a recent decision: which tradeoffs I weighed, what tipped the balance, what I was willing to give up, and what would have changed my mind'],
    ['⚓','Dependencies','what I rely on and where I could build more options'],
    ['🌱','Opportunities','an opening I could act on with what I already have'],
    ['🏆','Achievements','what my past wins reveal about how I work']
  ];
  swimTopics.forEach(([icon,name,topic],index)=>{
    const group=index<6?swim.prompts:swim.more;
    group.push([icon,name,`Help me discover ${topic}. Start with one easy question. Follow my examples, reflect one grounded connection I might have missed, and invite me to confirm or refine it. Keep it conversational and offer a small experiment if useful.`]);
  });
  types.push({name:'Drawing',icon:'✏️',prompts:[
    ['💡','What should I draw?','Offer three specific things I could sketch, based on my interests or what might be near me. Make one easy, one playful and one a stretch. Ask which catches my eye, then give me a first mark to make.'],
    ['👁️','Draw what I see','Give me a five-minute observation exercise using an everyday object. Show how to compare shapes, angles and negative space before adding details.'],
    ['◼️','Learn light and shadow','Use a simple subject to teach me how light direction, shadow shapes and values work. Give me a three-value sketch exercise and one thing to check afterward.'],
    ['📐','Practice perspective','Explain perspective with a quick sketch I can make on paper. Start with a box or room at my level, then offer a harder variation if I am ready.'],
    ['🤸','Capture movement','Give me a short gesture drawing drill. Show how to find the line of action and capture weight before worrying about anatomy or detail.'],
    ['🖍️','Find my drawing style','Help me notice what subjects and visual choices I keep coming back to. Give me a small experiment drawing the same subject two ways to see what feels like mine.']
  ],more:[
    ['🎞️','Frame a composition','Offer three thumbnail arrangements for my subject. Explain how each guides the eye and help me choose one that fits the feeling I want.'],
    ['✒️','Practice line and texture','Teach me how line weight, hatching or texture can show form. Give me one short drill with the tools I already have.'],
    ['🧩','Build forms from shapes','Show me how to break a subject I choose into simple 3D forms, then help me rebuild it from a new angle when I am ready.'],
    ['🎨','Try a different medium','Help me pick a medium for the effect I want, such as pencil, ink, charcoal or digital. Give me a tiny test that reveals what the medium does well.'],
    ['🔍','Get feedback on a sketch','Ask me to share a sketch and tell you what I wanted it to do. Point out one thing working and one specific adjustment I can try.'],
    ['📒','Build a drawing project','Help me shape a recurring interest into a sketchbook series, comic or illustration project. Set a small first milestone and one skill to practice along the way.']
  ]});
  types.push({name:'WORK',icon:'💼',prompts:[
    ['🧭','Career Coach','Start Career Coach','career-coach-start'],
    ['🔎','Hidden Strengths','Ask me about an ordinary problem I handled well. Look at what I noticed and did, then use another example to test which skills might transfer to other work. Ask one question at a time.'],
    ['⚡','Work Fit','Help me find what gives me energy at work and what drains it. Start with one specific moment from a recent workday and explore whether the task, team, or conditions mattered most.'],
    ['🗺️','Explore Roles','Help me find one adjacent role and one less obvious career possibility. Use examples I have shared or ask for one first. Explain what each job is like on an ordinary day and what I would need to verify.'],
    ['🧪','Test a Career','Help me try a small piece of a career I am curious about. Define a low-cost experiment I can do this week, what it will teach me, and what result would change my mind.'],
    ['⚖️','Stay or Go','Help me compare staying, changing my role or employer, and leaving. Ask one question about my biggest constraint, then help me identify which conditions would make each choice realistic.']
  ],more:[
    ['📄','Résumé Tune-Up','Help me tailor my résumé to a role. Ask for the job description and relevant experience. Draft accomplishment bullets from evidence I supply and leave any missing numbers for me to verify.'],
    ['🎙️','Mock Interview','Ask what role I am interviewing for, then give me one realistic question at a time. Wait for my reply and give specific feedback plus a chance to try again.'],
    ['🤝','Networking Note','Help me write a short note requesting an informational conversation. Ask who I am contacting and what I want to learn, then draft a specific and easy-to-answer request.'],
    ['💬','Work Conversation','Help me prepare for a difficult workplace conversation. Clarify what happened and the outcome I want, then offer a concrete opening and a response to likely pushback.'],
    ['📈','Ask for a Raise','Help me prepare a compensation conversation. Start with a recent contribution I can substantiate, then help me assemble the evidence, phrase my ask, and prepare for a few possible responses.'],
    ['📋','Compare Offers','Help me compare job offers on scope, compensation, working conditions, growth, and personal priorities. Ask which trade-off matters most and flag any missing terms I should clarify.']
  ]});
  const ordered=['Writer','Music','Drawing','Hypnotist','Social','SWIM','Still Waters','Internal','Podcast Style','Parent','Learn','WORK']
    .map(name=>name==='SWIM'?swim:types.find(type=>type.name===name));
  const coachingPrompts=[
    ['🧭','Coach Me','Help me choose a useful focus for this session.', 'coach-start'],
    ['🎯','Clarify a Goal','Help me turn something I want into a clear goal and a way to recognize progress.', 'coach-start'],
    ['🛠️','Practice a Skill','Help me choose a small practice exercise for a skill I want to build, then give feedback on my attempt.', 'coach-start'],
    ['🧪','Test an Assumption','Help me identify an assumption I am making and choose a low-cost way to check it.', 'coach-start'],
    ['👣','Plan a Next Step','Help me choose one manageable step, anticipate the main obstacle, and decide when to check back.', 'coach-start'],
    ['🔎','Lost & Found','Help me retrace what happened to an item I misplaced.', 'lost-found-start']
  ];
  ordered.forEach(type=>{type.coaching=coachingPrompts;});
  if(typeof module!=='undefined' && module.exports)module.exports=ordered;
  else root.LakePromptTypes=ordered;
})(typeof window==='undefined'?globalThis:window);
