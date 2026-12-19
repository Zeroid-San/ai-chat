/**
 * Landing-page suggestion pool.
 *
 * 120 short ideas across 14 interest areas. The landing page shows four at a
 * time and re-rolls them after every pick, so the row never feels static.
 * Two local signals shape the odds:
 *   - categories the visitor has clicked before (localStorage), and
 *   - keywords from their own chat titles when they are signed in.
 */

const STORE_KEY = 'nova.promptAffinity.v1';
const MAX_RECENT = 24;

export const IDEAS = [
  // Writing
  { c: 'writing', label: 'Launch announcement', prompt: 'Write a product launch announcement for an AI app, with a headline, three benefits and a call to action.' },
  { c: 'writing', label: 'Cold email', prompt: 'Write a friendly cold email introducing a small design studio to a local business.' },
  { c: 'writing', label: 'Apology note', prompt: 'Help me apologise to a client for a missed deadline without sounding defensive.' },
  { c: 'writing', label: 'LinkedIn post', prompt: 'Turn this achievement into a LinkedIn post that sounds confident, not boastful: [paste achievement].' },
  { c: 'writing', label: 'Product description', prompt: 'Write a warm product description for a handmade ceramic mug.' },
  { c: 'writing', label: 'Short story', prompt: 'Write a 300-word short story about a lighthouse keeper who finds a message in a bottle.' },
  { c: 'writing', label: 'City poem', prompt: 'Write a short poem about city rain at night.' },
  { c: 'writing', label: 'Professional bio', prompt: 'Write a 60-word professional bio for a software engineer who loves teaching.' },
  { c: 'writing', label: 'Meeting recap', prompt: 'Turn these rough notes into a clear meeting recap with action items: [paste notes].' },
  { c: 'writing', label: 'Wedding toast', prompt: 'Write a funny, heartfelt 90-second wedding toast for my best friend.' },

  // Code
  { c: 'code', label: 'Debug this', prompt: 'Help me debug this error and explain the fix: [paste error].' },
  { c: 'code', label: 'Explain code', prompt: 'Explain what this code does, line by line, for a beginner: [paste code].' },
  { c: 'code', label: 'Write a regex', prompt: 'Write a regex that matches email addresses and explain each part.' },
  { c: 'code', label: 'SQL query', prompt: 'Write a SQL query that finds the top five customers by revenue this year.' },
  { c: 'code', label: 'Unit tests', prompt: 'Write unit tests for this function, including edge cases: [paste function].' },
  { c: 'code', label: 'Refactor this', prompt: 'Refactor this function to be shorter and easier to read: [paste code].' },
  { c: 'code', label: 'Design an API', prompt: 'Design a REST API for a simple booking system, with endpoints and example requests.' },
  { c: 'code', label: 'CSS layout', prompt: 'Build a responsive two-column card layout in plain CSS.' },
  { c: 'code', label: 'Undo a commit', prompt: 'Walk me through undoing my last commit without losing the changes.' },
  { c: 'code', label: 'Python script', prompt: 'Write a Python script that renames files in a folder by date.' },
  { c: 'code', label: 'TypeScript types', prompt: 'Convert this JavaScript to TypeScript and add useful types: [paste code].' },
  { c: 'code', label: 'Code review', prompt: 'Review this code for bugs, performance and readability: [paste code].' },

  // Business
  { c: 'business', label: 'One-page plan', prompt: 'Draft a one-page business plan for a small coffee roastery.' },
  { c: 'business', label: 'Pricing tiers', prompt: 'Suggest three pricing tiers for a note-taking app and explain the reasoning.' },
  { c: 'business', label: 'Pitch deck', prompt: 'Outline a 10-slide pitch deck for an early-stage climate startup.' },
  { c: 'business', label: 'SWOT analysis', prompt: 'Run a SWOT analysis for a neighbourhood gym.' },
  { c: 'business', label: 'Interview questions', prompt: 'Write 10 unbiased customer interview questions for a meal-planning app.' },
  { c: 'business', label: '30-day marketing', prompt: 'Create a 30-day marketing plan for a new online course.' },
  { c: 'business', label: 'Name ideas', prompt: 'Suggest 15 catchy names for a plant subscription service.' },
  { c: 'business', label: 'Landing copy', prompt: 'Write landing page copy for a tool that helps freelancers invoice faster.' },
  { c: 'business', label: 'Salary chat', prompt: 'Help me negotiate a higher salary with concrete phrases I can use.' },
  { c: 'business', label: 'Write OKRs', prompt: 'Turn this goal into three measurable OKRs for the next quarter: [paste goal].' },

  // Learning
  { c: 'learning', label: 'Explain simply', prompt: "Explain quantum entanglement like I'm 12, with one everyday analogy." },
  { c: 'learning', label: 'Study plan', prompt: 'Build a four-week study plan for learning Spanish from scratch.' },
  { c: 'learning', label: 'Quiz me', prompt: 'Quiz me on the basics of photosynthesis, one question at a time.' },
  { c: 'learning', label: 'Space race', prompt: 'Give me a short timeline of the space race with the key moments.' },
  { c: 'learning', label: 'Solve this', prompt: 'Walk me through solving 3x² − 12x + 9 = 0 step by step.' },
  { c: 'learning', label: 'Idioms', prompt: 'Teach me 10 useful English idioms and use each in a sentence.' },
  { c: 'learning', label: 'How vaccines work', prompt: 'Explain how vaccines train the immune system, in plain language.' },
  { c: 'learning', label: 'Book summary', prompt: 'Summarise the main ideas of Thinking, Fast and Slow in 200 words.' },
  { c: 'learning', label: 'Both sides', prompt: 'Give me both sides of the argument for four-day workweeks.' },
  { c: 'learning', label: 'Make flash cards', prompt: 'Turn these notes into 15 flash cards: [paste notes].' },

  // Travel
  { c: 'travel', label: 'Japan itinerary', prompt: 'Plan a seven-day Japan trip on a budget, with a day-by-day itinerary.' },
  { c: 'travel', label: 'Packing list', prompt: 'Make a carry-on packing list for a 10-day trip to Iceland in autumn.' },
  { c: 'travel', label: 'Weekend escape', prompt: 'Suggest three affordable weekend getaways near [city].' },
  { c: 'travel', label: 'Food tour', prompt: 'Plan a one-day food tour of Istanbul on foot.' },
  { c: 'travel', label: 'Highlands road trip', prompt: 'Plan a five-day road trip through the Scottish Highlands.' },
  { c: 'travel', label: 'Travel phrases', prompt: 'Teach me 20 essential phrases in Japanese for tourists.' },
  { c: 'travel', label: 'Portugal budget', prompt: 'Estimate a two-week travel budget for Portugal for one person.' },
  { c: 'travel', label: 'Cheaper flights', prompt: 'Explain how to find cheaper flights without wasting hours.' },

  // Food
  { c: 'food', label: 'Dinner in 20', prompt: 'Give me five 20-minute dinner ideas with ingredients I probably have.' },
  { c: 'food', label: 'Meal prep', prompt: 'Build a week of healthy meal-prep lunches with a shared shopping list.' },
  { c: 'food', label: 'Use chickpeas', prompt: 'Create a vegetarian recipe using chickpeas, spinach and lemon.' },
  { c: 'food', label: 'Bake bread', prompt: 'Explain how to bake crusty bread at home, step by step.' },
  { c: 'food', label: 'Drink pairings', prompt: 'Suggest drink pairings for a spicy Thai dinner.' },
  { c: 'food', label: 'Leftover rice', prompt: 'Turn leftover rice and vegetables into three different meals.' },
  { c: 'food', label: 'Coffee methods', prompt: 'Explain the difference between pour-over, French press and espresso.' },
  { c: 'food', label: 'Balanced plate', prompt: 'Explain protein, carbs and fats in simple terms and how to balance a plate.' },

  // Health
  { c: 'health', label: 'Home workout', prompt: 'Design a 20-minute home workout with no equipment.' },
  { c: 'health', label: 'Fix my sleep', prompt: 'Give me a practical plan to fix a late-night sleep schedule.' },
  { c: 'health', label: 'Desk stretches', prompt: 'Show me a five-minute desk stretch routine for back and shoulders.' },
  { c: 'health', label: 'Couch to 5K', prompt: 'Build an eight-week couch-to-5K plan.' },
  { c: 'health', label: 'Calm breathing', prompt: 'Teach me three breathing techniques for stressful moments.' },
  { c: 'health', label: 'Build a habit', prompt: 'Help me build one small health habit and track it for 30 days.' },
  { c: 'health', label: 'How much water', prompt: 'Explain how much water I actually need and what counts.' },
  { c: 'health', label: 'Desk setup', prompt: 'Give me a checklist for setting up a laptop desk ergonomically.' },

  // Finance
  { c: 'finance', label: 'Monthly budget', prompt: 'Help me build a simple monthly budget from my income and fixed costs.' },
  { c: 'finance', label: 'Cut expenses', prompt: 'Suggest 10 realistic ways to cut monthly expenses without misery.' },
  { c: 'finance', label: 'Index funds', prompt: 'Explain index funds to a beginner, including the risks.' },
  { c: 'finance', label: 'Debt payoff', prompt: 'Compare snowball and avalanche debt payoff methods with an example.' },
  { c: 'finance', label: 'Side income', prompt: 'Brainstorm 10 realistic side-income ideas for a designer.' },
  { c: 'finance', label: 'Emergency fund', prompt: 'How much emergency savings do I need, and where should I keep it?' },
  { c: 'finance', label: 'Car or save?', prompt: 'Help me decide whether to buy a car now or keep saving.' },
  { c: 'finance', label: 'Tax brackets', prompt: 'Explain how income tax brackets work with a simple example.' },

  // Career
  { c: 'career', label: 'Resume bullet', prompt: 'Improve this resume bullet so it shows impact: [paste bullet].' },
  { c: 'career', label: 'Mock interview', prompt: 'Ask me five behavioural interview questions and coach my answers.' },
  { c: 'career', label: 'Career switch', prompt: 'Outline a six-month plan to move from marketing into product design.' },
  { c: 'career', label: 'Cover letter', prompt: 'Write a cover letter for a junior data analyst role.' },
  { c: 'career', label: 'Reconnect', prompt: 'Write a short, warm message to reconnect with a former colleague.' },
  { c: 'career', label: 'Give feedback', prompt: 'Help me give constructive feedback to a teammate who misses deadlines.' },
  { c: 'career', label: 'Promotion case', prompt: 'Build a case for my promotion using these achievements: [paste].' },
  { c: 'career', label: 'Remote routine', prompt: 'Suggest routines to stay focused and separate work from home.' },

  // Creativity
  { c: 'creativity', label: 'Story ideas', prompt: 'Give me 10 story ideas about a city where dreams are currency.' },
  { c: 'creativity', label: 'Character idea', prompt: 'Create a flawed but likable character for a mystery novel.' },
  { c: 'creativity', label: 'Fantasy names', prompt: 'Generate 20 names for a fantasy kingdom with short explanations.' },
  { c: 'creativity', label: 'First snow haiku', prompt: 'Write a haiku about the first snow.' },
  { c: 'creativity', label: 'Design brief', prompt: 'Write a design brief for a cozy reading app.' },
  { c: 'creativity', label: 'Colour palette', prompt: 'Suggest a five-colour palette for a calm productivity app.' },
  { c: 'creativity', label: 'Logo concepts', prompt: 'Brainstorm five simple logo concepts for a bakery called Ember.' },
  { c: 'creativity', label: 'Beat the block', prompt: 'Give me 10 prompts to break a creative block.' },

  // Productivity
  { c: 'productivity', label: 'Plan my day', prompt: 'Help me plan a focused day around three priorities.' },
  { c: 'productivity', label: 'Inbox zero', prompt: 'Teach me a simple system to reach inbox zero in 20 minutes a day.' },
  { c: 'productivity', label: 'Stop delaying', prompt: 'Why do I procrastinate, and what can I do about it today?' },
  { c: 'productivity', label: 'Clean up notes', prompt: 'Turn this messy note into a clean outline: [paste note].' },
  { c: 'productivity', label: 'Weekly review', prompt: 'Give me a 15-minute weekly review checklist.' },
  { c: 'productivity', label: 'Deep work block', prompt: 'Design a distraction-free 90-minute deep work block.' },
  { c: 'productivity', label: 'Decide better', prompt: 'Give me a simple framework for making hard decisions.' },
  { c: 'productivity', label: 'Automate tasks', prompt: 'Suggest five everyday tasks I could automate this week.' },

  // Tech
  { c: 'tech', label: 'Pick a laptop', prompt: 'Help me choose a laptop for coding and light video editing.' },
  { c: 'tech', label: 'Password safety', prompt: "Explain how password managers work and why they're safer." },
  { c: 'tech', label: 'Backup photos', prompt: 'Design a simple 3-2-1 backup plan for my photos.' },
  { c: 'tech', label: 'Smart home', prompt: 'Suggest a beginner-friendly smart home setup under $200.' },
  { c: 'tech', label: 'Compare AI tools', prompt: 'Compare AI tools for writing, coding and image generation.' },
  { c: 'tech', label: 'Privacy check', prompt: 'Give me a practical checklist to improve my online privacy.' },
  { c: 'tech', label: 'Battery life', prompt: 'Explain why phone batteries degrade and how to slow it down.' },
  { c: 'tech', label: 'Slow Wi-Fi', prompt: 'Help me diagnose slow Wi-Fi at home.' },

  // Science
  { c: 'science', label: 'Black holes', prompt: "Explain how black holes form and why they don't suck everything in." },
  { c: 'science', label: 'DNA to protein', prompt: 'Explain how DNA becomes a protein, step by step.' },
  { c: 'science', label: 'Climate causes', prompt: 'Explain the main causes of climate change with clear numbers.' },
  { c: 'science', label: 'Blue sky', prompt: 'Explain why the sky is blue, then why sunsets are red.' },
  { c: 'science', label: 'Deep ocean', prompt: 'Describe three surprising facts about the deep ocean.' },
  { c: 'science', label: 'Math puzzle', prompt: 'Give me a fun math puzzle and let me solve it before revealing the answer.' },

  // Fun
  { c: 'fun', label: 'Would you rather', prompt: "Ask me 10 fun 'would you rather' questions, one at a time." },
  { c: 'fun', label: 'Tricky riddle', prompt: 'Give me a tricky riddle and wait for my guess.' },
  { c: 'fun', label: 'Trivia quiz', prompt: 'Quiz me with 10 general knowledge questions.' },
  { c: 'fun', label: 'Programmer joke', prompt: 'Tell me a clever joke about programmers.' },
  { c: 'fun', label: 'Rainy Sunday', prompt: 'Recommend five movies for a rainy Sunday.' },
  { c: 'fun', label: 'Sunset playlist', prompt: 'Build a 10-song playlist for a long drive at sunset.' },
  { c: 'fun', label: 'Party game', prompt: 'Invent a simple party game for six people.' },
  { c: 'fun', label: 'Perfect Tokyo day', prompt: 'Describe my perfect day in Tokyo in vivid detail.' }
];

export const CATEGORY_KEYWORDS = {
  writing: ['write', 'email', 'post', 'blog', 'story', 'copy', 'draft', 'letter', 'resume', 'announcement'],
  code: ['code', 'javascript', 'python', 'api', 'bug', 'error', 'react', 'sql', 'css', 'html', 'typescript', 'function', 'debug', 'git'],
  business: ['business', 'startup', 'market', 'pricing', 'pitch', 'sales', 'brand', 'customer', 'product', 'plan', 'revenue'],
  learning: ['explain', 'learn', 'study', 'history', 'science', 'math', 'book', 'language', 'quiz', 'school'],
  travel: ['trip', 'travel', 'flight', 'hotel', 'japan', 'vacation', 'itinerary', 'city', 'tour'],
  food: ['recipe', 'dinner', 'cook', 'food', 'meal', 'bake', 'coffee', 'eat', 'lunch'],
  health: ['health', 'workout', 'sleep', 'run', 'stress', 'habit', 'exercise', 'diet', 'gym'],
  finance: ['money', 'budget', 'invest', 'debt', 'tax', 'save', 'saving', 'finance', 'salary', 'cost'],
  career: ['job', 'career', 'interview', 'resume', 'promotion', 'manager', 'work', 'hire'],
  creativity: ['idea', 'design', 'story', 'character', 'name', 'poem', 'creative', 'logo', 'art'],
  productivity: ['plan', 'focus', 'task', 'time', 'procrastinat', 'note', 'organise', 'organize', 'routine', 'todo'],
  tech: ['laptop', 'phone', 'wifi', 'password', 'privacy', 'backup', 'ai', 'tool', 'device', 'computer'],
  science: ['space', 'physics', 'biology', 'climate', 'ocean', 'dna', 'black hole', 'chemistry'],
  fun: ['joke', 'riddle', 'game', 'movie', 'music', 'trivia', 'fun', 'playlist']
};

export function readAffinity() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    return {
      cats: raw.cats && typeof raw.cats === 'object' ? raw.cats : {},
      recent: Array.isArray(raw.recent) ? raw.recent.slice(0, MAX_RECENT) : []
    };
  } catch {
    return { cats: {}, recent: [] };
  }
}

function writeAffinity(data) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(data));
  } catch {
    /* Private mode or storage disabled — suggestions still work. */
  }
}

/** Remember a pick so future rows lean the same way and avoid repeats. */
export function recordPick(idea) {
  if (!idea?.prompt || !idea?.c) return;
  const data = readAffinity();
  data.cats[idea.c] = Number(data.cats[idea.c] || 0) + 1;
  data.recent = [idea.prompt, ...data.recent.filter((prompt) => prompt !== idea.prompt)].slice(
    0,
    MAX_RECENT
  );
  writeAffinity(data);
}

/** Turn a signed-in visitor's chat titles into category scores. */
export function behaviorFromChats(chats) {
  const scores = {};
  for (const chat of chats || []) {
    const text = String(chat?.title || '').toLowerCase();
    if (!text) continue;
    for (const [category, words] of Object.entries(CATEGORY_KEYWORDS)) {
      if (words.some((word) => text.includes(word))) {
        scores[category] = (scores[category] || 0) + 1;
      }
    }
  }
  return scores;
}

/**
 * Weighted, no-repeat sample of four ideas.
 * `scores` comes from the account's chat history; local clicks are read here.
 */
export function pickIdeas({ count = 4, scores = {} } = {}) {
  const { cats, recent } = readAffinity();
  let pool = IDEAS.filter((idea) => !recent.includes(idea.prompt));
  if (pool.length < count) pool = IDEAS.slice();

  const chosen = [];
  while (chosen.length < count && pool.length) {
    const weights = pool.map((idea) => {
      const local = Number(cats[idea.c] || 0);
      const account = Number(scores[idea.c] || 0);
      return 1 + local * 1.4 + account * 1.2;
    });
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let roll = Math.random() * total;
    let index = pool.length - 1;
    for (let i = 0; i < weights.length; i += 1) {
      roll -= weights[i];
      if (roll <= 0) {
        index = i;
        break;
      }
    }
    chosen.push(pool.splice(index, 1)[0]);
  }
  return chosen;
}
