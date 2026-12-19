/* NovaAI slash skills.
 *
 * Each entry becomes a `/command` in the chat composer. Selecting one inserts
 * the command, and sending it expands `template` into a full prompt. The user
 * still sees the short command in the conversation, while the model receives
 * the expanded instructions.
 */

const COMMANDS = [
  /* ------------------------------- Skills ------------------------------ */
  { command: 'skill', title: 'Combine multiple skills', category: 'Skills', template: 'Use the skills below together as one combined skill set, then complete the task.\n\nSkills: {{input}}' },

  /* ------------------------------ Writing ------------------------------ */
  { command: 'email', title: 'Write a professional email', category: 'Writing', template: 'Write a clear, professional email for the situation below. Keep it warm, specific, and easy to reply to. Include a subject line.\n\nSituation: {{input}}' },
  { command: 'reply', title: 'Draft a reply message', category: 'Writing', template: 'Draft a reply to the message below. Match the tone, answer every point, and keep it concise.\n\nMessage: {{input}}' },
  { command: 'summarize', title: 'Summarize text', category: 'Writing', template: 'Summarize the following text in 5 concise bullet points. Keep the key facts, numbers, and names; drop filler and repetition.\n\nText: {{input}}' },
  { command: 'humanize', title: 'Rewrite so it sounds human', category: 'Writing', template: 'Rewrite the following text so it sounds natural and human. Vary sentence length, remove corporate filler and AI clichés, and keep the meaning exactly the same.\n\nText: {{input}}' },
  { command: 'rewrite', title: 'Rewrite for clarity', category: 'Writing', template: 'Rewrite the following text for clarity. Use simpler words, shorter sentences, and a logical flow. Keep the meaning and tone.\n\nText: {{input}}' },
  { command: 'shorten', title: 'Shorten without losing meaning', category: 'Writing', template: 'Shorten the following text as much as possible without losing any important meaning. Aim for half the length.\n\nText: {{input}}' },
  { command: 'expand', title: 'Expand into more detail', category: 'Writing', template: 'Expand the following text into a fuller version with concrete details, examples, and transitions. Keep it coherent.\n\nText: {{input}}' },
  { command: 'outline', title: 'Create an outline', category: 'Writing', template: 'Create a clear, structured outline for the topic below. Use headings and nested bullets.\n\nTopic: {{input}}' },
  { command: 'blog', title: 'Write a blog post', category: 'Writing', template: 'Write an engaging blog post with a strong hook, short sections, and a useful takeaway. Include a title and subheadings.\n\nTopic: {{input}}' },
  { command: 'article', title: 'Write an article', category: 'Writing', template: 'Write a well-researched article with an introduction, three to five main sections, and a conclusion. Cite general sources where useful.\n\nTopic: {{input}}' },
  { command: 'story', title: 'Write a short story', category: 'Writing', template: 'Write a short story with a clear character, a conflict, and a satisfying ending. Show, do not tell.\n\nPremise: {{input}}' },
  { command: 'poem', title: 'Write a poem', category: 'Writing', template: 'Write a poem about the subject below. Choose a form that fits the mood and use vivid, specific imagery.\n\nSubject: {{input}}' },
  { command: 'caption', title: 'Write a social caption', category: 'Writing', template: 'Write three short social media captions for the post below. Make one warm, one witty, and one bold.\n\nPost context: {{input}}' },
  { command: 'bio', title: 'Write a short bio', category: 'Writing', template: 'Write a short, confident bio in first person (80–120 words) for the profile below.\n\nBackground: {{input}}' },
  { command: 'speech', title: 'Write a speech', category: 'Writing', template: 'Write a speech with a strong opening, three memorable points, and a closing call to action.\n\nOccasion and audience: {{input}}' },

  /* ------------------------------ Editing ------------------------------ */
  { command: 'proofread', title: 'Proofread and fix mistakes', category: 'Editing', template: 'Proofread the following text. Fix spelling, grammar, punctuation, and awkward phrasing. Then list the main changes you made.\n\nText: {{input}}' },
  { command: 'grammar', title: 'Fix grammar only', category: 'Editing', template: 'Fix only grammar, spelling, and punctuation in the text below. Do not rewrite the style or meaning. Return the corrected text.\n\nText: {{input}}' },
  { command: 'tone', title: 'Change the tone', category: 'Editing', template: 'Rewrite the text below in a {{input}} tone. Keep the meaning and all key details.' },
  { command: 'simplify', title: 'Simplify the language', category: 'Editing', template: 'Simplify the following text so a busy reader can understand it on the first pass. Use plain words and short sentences.\n\nText: {{input}}' },
  { command: 'formal', title: 'Make it formal', category: 'Editing', template: 'Rewrite the following text in a polished, formal tone suitable for a professional audience.\n\nText: {{input}}' },
  { command: 'casual', title: 'Make it casual', category: 'Editing', template: 'Rewrite the following text in a friendly, casual tone that still sounds competent.\n\nText: {{input}}' },
  { command: 'persuasive', title: 'Make it persuasive', category: 'Editing', template: 'Rewrite the following text to be more persuasive. Lead with the benefit, address objections, and end with a clear next step. Do not use hype.\n\nText: {{input}}' },
  { command: 'concise', title: 'Make it concise', category: 'Editing', template: 'Cut the following text down to its essential message. Remove redundancy and hedging while keeping the substance.\n\nText: {{input}}' },
  { command: 'active', title: 'Use active voice', category: 'Editing', template: 'Rewrite the following text in the active voice wherever possible. Keep the meaning intact.\n\nText: {{input}}' },
  { command: 'bullets', title: 'Turn into bullet points', category: 'Editing', template: 'Turn the following text into a tight, scannable bullet list grouped by theme.\n\nText: {{input}}' },

  /* ------------------------------- Coding ------------------------------ */
  { command: 'code', title: 'Write code', category: 'Coding', template: 'Write clean, working code for the task below. Explain the important parts briefly and note any assumptions.\n\nTask: {{input}}' },
  { command: 'debug', title: 'Debug this code', category: 'Coding', template: 'Find the bug in the code below. Explain the root cause, then provide the corrected code and a quick test.\n\nCode:\n{{input}}' },
  { command: 'explain-code', title: 'Explain code line by line', category: 'Coding', template: 'Explain what the following code does, section by section, in plain language. Point out anything surprising or risky.\n\nCode:\n{{input}}' },
  { command: 'review', title: 'Review code', category: 'Coding', template: 'Review the following code like a senior engineer. List real issues by severity, then suggest concrete fixes. Be direct but kind.\n\nCode:\n{{input}}' },
  { command: 'refactor', title: 'Refactor code', category: 'Coding', template: 'Refactor the following code for readability and maintainability without changing behavior. Show the before/after and explain the tradeoffs.\n\nCode:\n{{input}}' },
  { command: 'test', title: 'Write tests', category: 'Coding', template: 'Write focused tests for the following code. Cover the happy path, edge cases, and one failure case.\n\nCode:\n{{input}}' },
  { command: 'regex', title: 'Build a regex', category: 'Coding', template: 'Write a regular expression for the rule below, explain each part, and include test strings that should match and fail.\n\nRule: {{input}}' },
  { command: 'sql', title: 'Write SQL', category: 'Coding', template: 'Write a SQL query for the request below. Explain the joins and assumptions, and add an index suggestion if useful.\n\nRequest: {{input}}' },
  { command: 'api', title: 'Design an API', category: 'Coding', template: 'Design a clean API for the feature below. List endpoints, request/response shapes, status codes, and auth.\n\nFeature: {{input}}' },
  { command: 'bug', title: 'Write a bug report', category: 'Coding', template: 'Turn the following notes into a clear bug report with steps to reproduce, expected vs actual behavior, and environment details.\n\nNotes: {{input}}' },
  { command: 'commit', title: 'Write a commit message', category: 'Coding', template: 'Write a concise Conventional Commits message for the change below. Add a short body only if it helps.\n\nChange: {{input}}' },
  { command: 'pr', title: 'Write a pull request', category: 'Coding', template: 'Write a pull request description for the change below: summary, what changed, why, how it was tested, and risks.\n\nChange: {{input}}' },
  { command: 'docs', title: 'Write documentation', category: 'Coding', template: 'Write clear documentation for the code or feature below. Include purpose, usage, parameters, and one example.\n\nSubject: {{input}}' },
  { command: 'readme', title: 'Write a README', category: 'Coding', template: 'Write a README for the project below with install steps, usage, configuration, and a short architecture note.\n\nProject: {{input}}' },
  { command: 'optimize', title: 'Optimize performance', category: 'Coding', template: 'Analyze the code below for performance. Identify the real bottlenecks, then propose changes ordered by impact.\n\nCode:\n{{input}}' },
  { command: 'convert', title: 'Convert code between languages', category: 'Coding', template: 'Convert the following code to the target language, keeping the same behavior and idioms. Target: {{input}}' },
  { command: 'error', title: 'Explain an error', category: 'Coding', template: 'Explain this error message in plain language, list the most likely causes, and give a step-by-step fix.\n\nError: {{input}}' },
  { command: 'architecture', title: 'Design an architecture', category: 'Coding', template: 'Propose a practical architecture for the system below. Cover components, data flow, storage, and the main tradeoffs.\n\nSystem: {{input}}' },
  { command: 'schema', title: 'Design a database schema', category: 'Coding', template: 'Design a normalized database schema for the app below. Include tables, columns, types, keys, and relationships.\n\nApp: {{input}}' },

  /* ------------------------------ Learning ----------------------------- */
  { command: 'explain', title: 'Explain simply', category: 'Learning', template: 'Explain the topic below clearly and simply, with a concrete example and a short summary.\n\nTopic: {{input}}' },
  { command: 'teach', title: 'Teach me step by step', category: 'Learning', template: 'Teach me the topic below step by step, starting from what a beginner knows. Check my understanding with one question per step.\n\nTopic: {{input}}' },
  { command: 'example', title: 'Give examples', category: 'Learning', template: 'Give five varied, concrete examples that illustrate the concept below, then explain what each one shows.\n\nConcept: {{input}}' },
  { command: 'analogy', title: 'Explain with an analogy', category: 'Learning', template: 'Explain the concept below using a vivid everyday analogy. Then state where the analogy breaks down.\n\nConcept: {{input}}' },
  { command: 'compare', title: 'Compare two things', category: 'Learning', template: 'Compare the two things below across the dimensions that matter. End with when to choose each.\n\nThings: {{input}}' },
  { command: 'quiz', title: 'Quiz me', category: 'Learning', template: 'Quiz me on the topic below with 10 questions, one at a time. Wait for my answer before revealing the correct one.\n\nTopic: {{input}}' },
  { command: 'flashcards', title: 'Make flashcards', category: 'Learning', template: 'Create 15 flashcards for the topic below. Format each as "Front — Back" and keep answers short.\n\nTopic: {{input}}' },
  { command: 'study', title: 'Make a study plan', category: 'Learning', template: 'Build a realistic study plan for the goal below. Break it into daily sessions with checkpoints and review days.\n\nGoal: {{input}}' },
  { command: 'eli5', title: 'Explain like I am five', category: 'Learning', template: 'Explain the topic below as if I am five years old. Use simple words and one tiny story.\n\nTopic: {{input}}' },
  { command: 'deeper', title: 'Go deeper', category: 'Learning', template: 'Go deeper on the topic below. Cover the underlying mechanics, common misconceptions, and open questions.\n\nTopic: {{input}}' },
  { command: 'timeline', title: 'Build a timeline', category: 'Learning', template: 'Create a clear chronological timeline of the subject below with dates, key events, and why each mattered.\n\nSubject: {{input}}' },
  { command: 'proscons', title: 'List pros and cons', category: 'Learning', template: 'List the strongest pros and cons of the decision below, then give a balanced recommendation.\n\nDecision: {{input}}' },
  { command: 'define', title: 'Define a term', category: 'Learning', template: 'Define the term below precisely, then explain it in plain language and give one example and one non-example.\n\nTerm: {{input}}' },
  { command: 'roadmap', title: 'Build a learning roadmap', category: 'Learning', template: 'Build a learning roadmap for the skill below, from beginner to job-ready, with projects at each stage.\n\nSkill: {{input}}' },

  /* ------------------------------ Business ----------------------------- */
  { command: 'plan', title: 'Write a business plan', category: 'Business', template: 'Write a lean business plan for the idea below: problem, solution, customer, market, model, competition, and first 90 days.\n\nIdea: {{input}}' },
  { command: 'pitch', title: 'Write a pitch', category: 'Business', template: 'Write a 60-second pitch for the idea below. Cover the problem, solution, why now, and the ask.\n\nIdea: {{input}}' },
  { command: 'strategy', title: 'Draft a strategy', category: 'Business', template: 'Draft a practical strategy for the goal below: objectives, levers, sequence, owners, and risks.\n\nGoal: {{input}}' },
  { command: 'swot', title: 'Do a SWOT analysis', category: 'Business', template: 'Do a SWOT analysis for the business or decision below. Be specific, not generic.\n\nSubject: {{input}}' },
  { command: 'okr', title: 'Write OKRs', category: 'Business', template: 'Write three objectives and measurable key results for the goal below. Make the key results time-bound.\n\nGoal: {{input}}' },
  { command: 'meeting', title: 'Write a meeting agenda', category: 'Business', template: 'Write a focused meeting agenda for the topic below with time boxes, owners, and the decision to be made.\n\nTopic: {{input}}' },
  { command: 'minutes', title: 'Write meeting minutes', category: 'Business', template: 'Turn the notes below into clean meeting minutes: decisions, action items with owners, and open questions.\n\nNotes: {{input}}' },
  { command: 'proposal', title: 'Write a proposal', category: 'Business', template: 'Write a client proposal for the project below: scope, deliverables, timeline, price options, and next step.\n\nProject: {{input}}' },
  { command: 'negotiation', title: 'Plan a negotiation', category: 'Business', template: 'Help me plan the negotiation below. List my interests, their likely interests, my BATNA, tradeables, and a script for the opening.\n\nSituation: {{input}}' },
  { command: 'pricing', title: 'Suggest pricing', category: 'Business', template: 'Suggest a pricing strategy for the product below. Compare three models, recommend one, and explain the reasoning.\n\nProduct: {{input}}' },
  { command: 'launch', title: 'Plan a launch', category: 'Business', template: 'Plan a launch for the product below: timeline, channels, assets, metrics, and the first-week checklist.\n\nProduct: {{input}}' },
  { command: 'decision', title: 'Help me decide', category: 'Business', template: 'Help me make the decision below. List options, criteria, weights, risks, and a recommendation with the reasoning.\n\nDecision: {{input}}' },

  /* ------------------------------ Marketing ---------------------------- */
  { command: 'ad', title: 'Write an ad', category: 'Marketing', template: 'Write three short ads for the product below: one benefit-led, one problem-led, and one social-proof-led.\n\nProduct: {{input}}' },
  { command: 'landing', title: 'Write landing page copy', category: 'Marketing', template: 'Write landing page copy for the product below: headline, subhead, three benefits, proof, FAQ, and CTA.\n\nProduct: {{input}}' },
  { command: 'seo', title: 'Write SEO copy', category: 'Marketing', template: 'Write SEO-friendly copy for the keyword below. Include a title tag, meta description, H1, and a natural outline.\n\nKeyword: {{input}}' },
  { command: 'social', title: 'Write a social post', category: 'Marketing', template: 'Write a social post for the update below. Give one short version and one slightly longer story version.\n\nUpdate: {{input}}' },
  { command: 'newsletter', title: 'Write a newsletter', category: 'Marketing', template: 'Write a friendly newsletter for the topic below: subject line, preview text, short intro, three sections, and a CTA.\n\nTopic: {{input}}' },
  { command: 'campaign', title: 'Plan a campaign', category: 'Marketing', template: 'Plan a marketing campaign for the goal below: audience, message, channels, content calendar, budget, and success metrics.\n\nGoal: {{input}}' },
  { command: 'slogan', title: 'Create slogans', category: 'Marketing', template: 'Create ten short slogans for the brand below. Mix functional, emotional, and playful angles.\n\nBrand: {{input}}' },
  { command: 'persona', title: 'Build a customer persona', category: 'Marketing', template: 'Build a detailed customer persona for the product below: goals, pains, triggers, objections, and where they spend time.\n\nProduct: {{input}}' },
  { command: 'funnel', title: 'Map a funnel', category: 'Marketing', template: 'Map a conversion funnel for the offer below. For each stage, list the goal, friction, and one improvement.\n\nOffer: {{input}}' },
  { command: 'product', title: 'Write a product description', category: 'Marketing', template: 'Write a product description for the item below that sells the benefit without hype. Include a short and a long version.\n\nItem: {{input}}' },
  { command: 'press', title: 'Write a press release', category: 'Marketing', template: 'Write a press release for the announcement below with a headline, dateline, quote, boilerplate, and contact.\n\nAnnouncement: {{input}}' },
  { command: 'influencer', title: 'Draft an influencer pitch', category: 'Marketing', template: 'Draft a short, personal outreach message to a creator for the collaboration below. Make it easy to say yes.\n\nCollaboration: {{input}}' },

  /* -------------------------------- Data ------------------------------- */
  { command: 'analyze', title: 'Analyze data', category: 'Data', template: 'Analyze the data described below. List patterns, anomalies, and what they might mean, with caveats.\n\nData: {{input}}' },
  { command: 'chart', title: 'Suggest a chart', category: 'Data', template: 'Recommend the best chart type for the data below, explain why, and describe the axes and labels.\n\nData: {{input}}' },
  { command: 'clean', title: 'Plan data cleaning', category: 'Data', template: 'Write a data-cleaning plan for the dataset below: missing values, duplicates, types, outliers, and validation checks.\n\nDataset: {{input}}' },
  { command: 'stats', title: 'Explain the statistics', category: 'Data', template: 'Explain the statistical result below in plain language, including what it does and does not prove.\n\nResult: {{input}}' },
  { command: 'insight', title: 'Find insights', category: 'Data', template: 'Find three useful insights in the data below. For each, state the evidence, the so-what, and a suggested action.\n\nData: {{input}}' },
  { command: 'abtest', title: 'Design an A/B test', category: 'Data', template: 'Design an A/B test for the change below: hypothesis, metric, sample size logic, duration, and decision rule.\n\nChange: {{input}}' },
  { command: 'survey', title: 'Write a survey', category: 'Data', template: 'Write a short survey for the goal below. Use unbiased questions and a mix of scales and open questions.\n\nGoal: {{input}}' },
  { command: 'dashboard', title: 'Design a dashboard', category: 'Data', template: 'Design a dashboard for the audience below. List the key metrics, chart types, layout, and refresh cadence.\n\nAudience and goal: {{input}}' },
  { command: 'forecast', title: 'Make a forecast', category: 'Data', template: 'Make a simple forecast for the situation below. State assumptions, show the range, and flag the biggest uncertainty.\n\nSituation: {{input}}' },

  /* ------------------------------ Research ----------------------------- */
  { command: 'research', title: 'Research a topic', category: 'Research', template: 'Research the topic below. Give a structured overview, the main debates, and what to read next.\n\nTopic: {{input}}' },
  { command: 'sources', title: 'Find good sources', category: 'Research', template: 'Suggest reliable sources for the topic below. Explain why each is credible and what it is best for.\n\nTopic: {{input}}' },
  { command: 'literature', title: 'Summarize the literature', category: 'Research', template: 'Summarize the state of research on the topic below: consensus, disagreements, methods, and gaps.\n\nTopic: {{input}}' },
  { command: 'factcheck', title: 'Fact-check a claim', category: 'Research', template: 'Fact-check the claim below. Rate it true, partly true, misleading, or false, and explain the evidence.\n\nClaim: {{input}}' },
  { command: 'interview', title: 'Prepare interview questions', category: 'Research', template: 'Write ten thoughtful interview questions for the subject below, from warm-up to revealing.\n\nSubject: {{input}}' },
  { command: 'hypothesis', title: 'Form a hypothesis', category: 'Research', template: 'Turn the observation below into testable hypotheses. For each, suggest a method and what would falsify it.\n\nObservation: {{input}}' },
  { command: 'methodology', title: 'Choose a methodology', category: 'Research', template: 'Recommend a research methodology for the question below. Explain the design, sample, and limitations.\n\nQuestion: {{input}}' },
  { command: 'cite', title: 'Format citations', category: 'Research', template: 'Format the source details below in APA, MLA, and Chicago styles.\n\nSource details: {{input}}' },
  { command: 'notes', title: 'Take structured notes', category: 'Research', template: 'Turn the material below into structured notes: key ideas, evidence, questions, and a one-line summary.\n\nMaterial: {{input}}' },

  /* ---------------------------- Productivity --------------------------- */
  { command: 'todo', title: 'Turn this into a to-do list', category: 'Productivity', template: 'Turn the following brain dump into a prioritized to-do list with owners and estimates.\n\nBrain dump: {{input}}' },
  { command: 'plan-day', title: 'Plan my day', category: 'Productivity', template: 'Plan my day around the priorities below. Use time blocks, protect focus time, and include breaks.\n\nPriorities: {{input}}' },
  { command: 'prioritize', title: 'Prioritize tasks', category: 'Productivity', template: 'Prioritize the tasks below using impact and effort. Explain the order and what to drop.\n\nTasks: {{input}}' },
  { command: 'schedule', title: 'Build a schedule', category: 'Productivity', template: 'Build a realistic schedule for the period below, with buffers and a weekly review.\n\nContext: {{input}}' },
  { command: 'checklist', title: 'Make a checklist', category: 'Productivity', template: 'Create a complete checklist for the process below, ordered by when each step happens.\n\nProcess: {{input}}' },
  { command: 'automate', title: 'Suggest automation', category: 'Productivity', template: 'Suggest practical automations for the workflow below. For each, name the trigger, action, and tool.\n\nWorkflow: {{input}}' },
  { command: 'workflow', title: 'Design a workflow', category: 'Productivity', template: 'Design a simple workflow for the goal below: stages, handoffs, tools, and quality checks.\n\nGoal: {{input}}' },
  { command: 'template', title: 'Create a template', category: 'Productivity', template: 'Create a reusable template for the document below, with placeholders and brief instructions.\n\nDocument: {{input}}' },
  { command: 'goals', title: 'Set goals', category: 'Productivity', template: 'Turn the ambition below into specific goals with milestones, metrics, and a first action this week.\n\nAmbition: {{input}}' },
  { command: 'review-week', title: 'Run a weekly review', category: 'Productivity', template: 'Guide me through a weekly review of the notes below: wins, lessons, open loops, and next week’s focus.\n\nNotes: {{input}}' },

  /* ------------------------------ Creative ----------------------------- */
  { command: 'ideas', title: 'Generate ideas', category: 'Creative', template: 'Generate 15 varied ideas for the prompt below. Group them by angle and mark the three most promising.\n\nPrompt: {{input}}' },
  { command: 'names', title: 'Generate names', category: 'Creative', template: 'Generate 20 name ideas for the thing below. Mix descriptive, abstract, and playful. Check that they are easy to say.\n\nThing: {{input}}' },
  { command: 'storyidea', title: 'Generate story ideas', category: 'Creative', template: 'Generate ten story ideas for the theme below. Give each a logline and a twist.\n\nTheme: {{input}}' },
  { command: 'character', title: 'Create a character', category: 'Creative', template: 'Create a memorable character for the story below: appearance, voice, desire, wound, and contradiction.\n\nStory: {{input}}' },
  { command: 'world', title: 'Build a world', category: 'Creative', template: 'Build a believable world for the setting below. Cover geography, culture, power, technology, and one everyday detail.\n\nSetting: {{input}}' },
  { command: 'dialogue', title: 'Write dialogue', category: 'Creative', template: 'Write a short dialogue between the characters below. Let subtext carry the tension.\n\nSetup: {{input}}' },
  { command: 'script', title: 'Write a script', category: 'Creative', template: 'Write a short script for the scene below in proper screenplay format.\n\nScene: {{input}}' },
  { command: 'lyrics', title: 'Write song lyrics', category: 'Creative', template: 'Write song lyrics about the subject below with verses, a chorus, and a bridge. Match the mood.\n\nSubject: {{input}}' },
  { command: 'design', title: 'Suggest a design', category: 'Creative', template: 'Suggest a visual design direction for the project below: mood, type, color, layout, and one reference.\n\nProject: {{input}}' },
  { command: 'tagline', title: 'Write taglines', category: 'Creative', template: 'Write 15 short taglines for the brand below. Keep each under eight words.\n\nBrand: {{input}}' },
  { command: 'twist', title: 'Add a plot twist', category: 'Creative', template: 'Suggest five plot twists for the story below that feel earned, not random. Explain what each recontextualizes.\n\nStory: {{input}}' },

  /* ------------------------------- Career ------------------------------ */
  { command: 'resume', title: 'Improve my resume', category: 'Career', template: 'Improve the resume below. Rewrite bullets with action verbs and measurable results, and flag gaps.\n\nResume: {{input}}' },
  { command: 'cover', title: 'Write a cover letter', category: 'Career', template: 'Write a tailored cover letter for the role below. Connect my experience to their needs in under 350 words.\n\nRole and background: {{input}}' },
  { command: 'linkedin', title: 'Write a LinkedIn post', category: 'Career', template: 'Write a LinkedIn post about the update below. Start with a strong line, keep paragraphs short, and end with a question.\n\nUpdate: {{input}}' },
  { command: 'interviewprep', title: 'Prepare for an interview', category: 'Career', template: 'Prepare me for the interview below. List likely questions, strong answer structures, and questions to ask them.\n\nRole: {{input}}' },
  { command: 'salary', title: 'Negotiate salary', category: 'Career', template: 'Help me negotiate the offer below. Draft a script, list tradeables, and suggest a target and walk-away point.\n\nOffer: {{input}}' },
  { command: 'career', title: 'Plan a career move', category: 'Career', template: 'Map out the career move below: options, skills to build, timeline, and how to test the fit cheaply.\n\nSituation: {{input}}' },
  { command: 'skills', title: 'Identify skills to learn', category: 'Career', template: 'Identify the highest-leverage skills to learn for the goal below, and a 30-day plan for the first one.\n\nGoal: {{input}}' },
  { command: 'portfolio', title: 'Plan a portfolio', category: 'Career', template: 'Plan a portfolio for the role below: three projects that prove the right things, plus how to present them.\n\nRole: {{input}}' },
  { command: 'resignation', title: 'Write a resignation letter', category: 'Career', template: 'Write a short, gracious resignation letter for the situation below. Keep it professional and leave the door open.\n\nSituation: {{input}}' },

  /* ---------------------------- Communication -------------------------- */
  { command: 'apology', title: 'Write an apology', category: 'Communication', template: 'Write a sincere apology for the situation below. Own the impact, avoid excuses, and say how it will be fixed.\n\nSituation: {{input}}' },
  { command: 'complaint', title: 'Write a complaint', category: 'Communication', template: 'Write a firm but polite complaint about the issue below. State the facts, the impact, and the resolution I want.\n\nIssue: {{input}}' },
  { command: 'thank', title: 'Write a thank-you note', category: 'Communication', template: 'Write a warm, specific thank-you note for the situation below.\n\nSituation: {{input}}' },
  { command: 'feedback', title: 'Give constructive feedback', category: 'Communication', template: 'Turn the observation below into constructive feedback using situation, behavior, and impact. Add a clear request.\n\nObservation: {{input}}' },
  { command: 'difficult', title: 'Handle a difficult conversation', category: 'Communication', template: 'Help me prepare for the difficult conversation below. Clarify my goal, draft an opening, and plan for likely reactions.\n\nSituation: {{input}}' },
  { command: 'followup', title: 'Write a follow-up', category: 'Communication', template: 'Write a short follow-up message for the context below. Be helpful, not pushy, and make the next step obvious.\n\nContext: {{input}}' },
  { command: 'intro', title: 'Write an introduction', category: 'Communication', template: 'Write a brief introduction for the situation below. Make it warm and give the other person an easy way in.\n\nSituation: {{input}}' },
  { command: 'update', title: 'Write a status update', category: 'Communication', template: 'Write a crisp status update for the project below: done, in progress, blocked, and next.\n\nProject: {{input}}' },
  { command: 'decline', title: 'Decline politely', category: 'Communication', template: 'Write a polite decline for the request below. Be clear, appreciative, and brief.\n\nRequest: {{input}}' },
  { command: 'persuade', title: 'Write a persuasive message', category: 'Communication', template: 'Write a persuasive message for the goal below. Lead with their interest, address the main objection, and end with a small ask.\n\nGoal: {{input}}' },

  /* -------------------------------- Life ------------------------------- */
  { command: 'meal', title: 'Plan meals', category: 'Life', template: 'Plan a week of meals for the preferences below. Include a grocery list grouped by aisle and one batch-cook idea.\n\nPreferences: {{input}}' },
  { command: 'workout', title: 'Create a workout', category: 'Life', template: 'Create a safe weekly workout plan for the goal and level below. Include warm-up, main work, and rest days.\n\nGoal and level: {{input}}' },
  { command: 'travel', title: 'Plan a trip', category: 'Life', template: 'Plan a trip for the details below: day-by-day itinerary, budget estimate, and three local tips.\n\nDetails: {{input}}' },
  { command: 'packing', title: 'Make a packing list', category: 'Life', template: 'Make a packing list for the trip below, grouped by category, with a “do not forget” section.\n\nTrip: {{input}}' },
  { command: 'budget', title: 'Make a budget', category: 'Life', template: 'Make a simple monthly budget for the situation below. Use 50/30/20 as a starting point and suggest one cut.\n\nSituation: {{input}}' },
  { command: 'habit', title: 'Build a habit', category: 'Life', template: 'Design a habit plan for the goal below: cue, tiny action, reward, tracking, and a plan for missed days.\n\nHabit: {{input}}' },
  { command: 'routine', title: 'Design a routine', category: 'Life', template: 'Design a realistic morning or evening routine for the constraints below. Keep it under 45 minutes.\n\nConstraints: {{input}}' },
  { command: 'gift', title: 'Find gift ideas', category: 'Life', template: 'Suggest ten thoughtful gift ideas for the person below, across three price ranges.\n\nPerson: {{input}}' },
  { command: 'recipe', title: 'Create a recipe', category: 'Life', template: 'Create a recipe using the ingredients below. Include quantities, steps, time, and one substitution.\n\nIngredients: {{input}}' },

  /* ------------------------------- Health ------------------------------ */
  { command: 'sleep', title: 'Improve sleep', category: 'Health', template: 'Suggest a practical plan to improve sleep based on the routine below. Keep it evidence-based and simple.\n\nRoutine: {{input}}' },
  { command: 'stress', title: 'Manage stress', category: 'Health', template: 'Suggest three practical stress-management techniques for the situation below, with how and when to use each.\n\nSituation: {{input}}' },
  { command: 'nutrition', title: 'Plan nutrition', category: 'Health', template: 'Build a balanced daily nutrition framework for the goal below. Note that this is general information, not medical advice.\n\nGoal: {{input}}' },
  { command: 'fitness', title: 'Plan fitness', category: 'Health', template: 'Build a progressive fitness plan for the goal below, with weekly structure and recovery. General guidance only.\n\nGoal: {{input}}' },
  { command: 'mindfulness', title: 'Practice mindfulness', category: 'Health', template: 'Guide me through a short mindfulness exercise for the situation below. Keep it under five minutes.\n\nSituation: {{input}}' },
  { command: 'energy', title: 'Boost daily energy', category: 'Health', template: 'Suggest practical ways to improve daily energy for the routine below. Flag when to see a professional.\n\nRoutine: {{input}}' },

  /* ------------------------------- Finance ----------------------------- */
  { command: 'savings', title: 'Make a savings plan', category: 'Finance', template: 'Make a realistic savings plan for the goal below, with a monthly target and two automations.\n\nGoal: {{input}}' },
  { command: 'invest', title: 'Explain investing', category: 'Finance', template: 'Explain the investing concept below in plain language, including risk and a common mistake. General information, not advice.\n\nConcept: {{input}}' },
  { command: 'debt', title: 'Plan debt payoff', category: 'Finance', template: 'Compare snowball and avalanche payoff plans for the debts below, then recommend one with a timeline.\n\nDebts: {{input}}' },
  { command: 'expense', title: 'Track expenses', category: 'Finance', template: 'Suggest a simple expense-tracking setup for the spending patterns below, with categories and a weekly check-in.\n\nPatterns: {{input}}' },
  { command: 'money', title: 'Improve money habits', category: 'Finance', template: 'Suggest three realistic money habits for the situation below, with a 30-day implementation plan.\n\nSituation: {{input}}' },

  /* ------------------------------ Security ----------------------------- */
  { command: 'security', title: 'Review security', category: 'Security', template: 'Review the setup below for security risks. List findings by severity with concrete fixes.\n\nSetup: {{input}}' },
  { command: 'password', title: 'Create a password policy', category: 'Security', template: 'Write a practical password and account-security policy for the team or product below.\n\nContext: {{input}}' },
  { command: 'phishing', title: 'Spot phishing', category: 'Security', template: 'Explain how to spot phishing in the scenario below, list red flags, and give a safe response checklist.\n\nScenario: {{input}}' },
  { command: 'privacy', title: 'Improve privacy', category: 'Security', template: 'Suggest concrete privacy improvements for the product or workflow below, mapped to likely risks.\n\nContext: {{input}}' },
  { command: 'threat', title: 'Model threats', category: 'Security', template: 'Do a lightweight threat model for the system below: assets, actors, entry points, threats, and mitigations.\n\nSystem: {{input}}' },
  { command: 'incident', title: 'Plan incident response', category: 'Security', template: 'Write an incident response plan for the scenario below: detect, contain, eradicate, recover, and communicate.\n\nScenario: {{input}}' },
  { command: 'backup', title: 'Plan backups', category: 'Security', template: 'Design a backup plan for the data below: frequency, retention, locations, and a restore test.\n\nData: {{input}}' },
  { command: 'access', title: 'Design access control', category: 'Security', template: 'Design an access-control model for the system below using least privilege. List roles and permissions.\n\nSystem: {{input}}' }
];

export const COMMAND_MAP = new Map(COMMANDS.map((item) => [item.command, item]));

export const COMMAND_CATEGORIES = [...new Set(COMMANDS.map((item) => item.category))];

export function findCommand(name) {
  return COMMAND_MAP.get(String(name || '').toLowerCase()) || null;
}

/**
 * Expand `/command some text` into a full prompt.
 * Returns null when the text is not a known slash command.
 */
export function expandCommand(raw) {
  const match = String(raw || '').match(/^\/([a-z0-9][a-z0-9-]*)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  const command = findCommand(match[1]);
  if (!command) return null;

  const args = (match[2] || '').trim();
  let prompt = command.template;
  if (prompt.includes('{{input}}')) {
    prompt = prompt.replace(/\{\{input\}\}/g, args);
  } else if (args) {
    prompt = `${prompt}\n\n${args}`;
  }

  prompt = prompt.trim();
  if (!prompt) return null;
  return { command, display: raw.trim(), prompt };
}

export { COMMANDS };
