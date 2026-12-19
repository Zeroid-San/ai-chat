import { api, icon, qs, qsa, toast } from './ui.js';
import { initTheme, toggleTheme, resolveTheme } from './theme.js';
import { navigate } from './motion.js?v=20261211a';
import { pickIdeas, recordPick, behaviorFromChats } from './prompt-ideas.js';

initTheme();

/* ------------------------------ Starfield ------------------------------ */
function starfield() {
  const canvas = qs('#starfield');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let stars = [];
  let width = 0;
  let height = 0;
  let raf = 0;
  let mouseX = 0;
  let mouseY = 0;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = Math.min(220, Math.floor((width * height) / 9000));
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 1.4 + 0.3,
      a: Math.random() * 0.6 + 0.2,
      speed: Math.random() * 0.14 + 0.03,
      phase: Math.random() * Math.PI * 2
    }));
  };

  const draw = (t = 0) => {
    ctx.clearRect(0, 0, width, height);
    const light = resolveTheme(document.documentElement.dataset.themeChoice) === 'light';
    for (const star of stars) {
      const twinkle = reduce ? star.a : star.a * (0.65 + 0.35 * Math.sin(t / 1300 + star.phase));
      ctx.beginPath();
      ctx.arc(
        star.x + mouseX * star.speed * 6,
        star.y + mouseY * star.speed * 6,
        star.r,
        0,
        Math.PI * 2
      );
      ctx.fillStyle = light
        ? `rgba(60, 90, 160, ${twinkle * 0.5})`
        : `rgba(190, 225, 255, ${twinkle})`;
      ctx.fill();
      if (!reduce) {
        star.y -= star.speed * 0.12;
        if (star.y < -4) {
          star.y = height + 4;
          star.x = Math.random() * width;
        }
      }
    }
    if (!reduce) raf = requestAnimationFrame(draw);
  };

  resize();
  draw();
  window.addEventListener('resize', resize);

  if (!reduce) {
    window.addEventListener('pointermove', (event) => {
      mouseX = (event.clientX / window.innerWidth - 0.5) * 2;
      mouseY = (event.clientY / window.innerHeight - 0.5) * 2;
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cancelAnimationFrame(raf);
      else raf = requestAnimationFrame(draw);
    });
  }
}
starfield();

/* ------------------------------ Header ------------------------------ */
const header = qs('.site-header');
const onScroll = () => header?.classList.toggle('scrolled', window.scrollY > 12);
onScroll();
window.addEventListener('scroll', onScroll, { passive: true });

/* --------------------------- Theme toggle --------------------------- */
const themeBtn = qs('[data-theme-toggle]');
const renderThemeIcon = () => {
  if (!themeBtn) return;
  const dark = resolveTheme(document.documentElement.dataset.themeChoice) === 'dark';
  themeBtn.innerHTML = icon(dark ? 'sun' : 'moon', 18);
  themeBtn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
};
renderThemeIcon();
themeBtn?.addEventListener('click', () => {
  toggleTheme();
  renderThemeIcon();
});

/* ---------------------------- Header state --------------------------- */
async function syncHeaderAuth() {
  try {
    const { user } = await api('/api/auth/me');
    const signedIn = Boolean(user);
    qsa('[data-auth="guest"]').forEach((node) => {
      node.hidden = signedIn;
    });
    qsa('[data-auth="user"]').forEach((node) => {
      node.hidden = !signedIn;
      if (signedIn && user?.name) node.textContent = 'Dashboard';
    });
    if (signedIn) personalizePrompts();
  } catch {
    /* Signed out, or the check failed — keep the default Log in / Get started. */
  }
}

/* ---------------------------- Site data ----------------------------- */
let currentSettings = null;

async function loadSite() {
  try {
    const { settings } = await api('/api/public/settings');
    currentSettings = settings;

    if (currentSettings?.siteName) {
      document.title = `${currentSettings.siteName} — Bring your ideas to life`;
      qsa('[data-site-name]').forEach((el) => {
        el.textContent = currentSettings.siteName;
      });
      const brandName = qs('.brand-lockup .brand-name');
      if (brandName) brandName.textContent = currentSettings.siteName;
    }
  } catch {
    /* The page is fully usable without the settings call. */
  }
}

/* ---------------------------- Composer ------------------------------ */
const form = qs('#hero-composer');
const promptEl = qs('#hero-prompt');
const sendBtn = qs('#hero-send');

const autoGrow = () => {
  if (!promptEl) return;
  promptEl.style.height = 'auto';
  promptEl.style.height = `${Math.min(promptEl.scrollHeight, 300)}px`;
};
promptEl?.addEventListener('input', autoGrow);

async function submitPrompt(text) {
  const value = String(text || '').trim();
  if (!value) {
    promptEl?.focus();
    return;
  }

  sessionStorage.setItem('nova.pendingPrompt', value);

  try {
    const me = await api('/api/auth/me');
    navigate(me?.user ? '/chat' : '/signup');
    return;
  } catch (err) {
    if (err.status === 401) {
      navigate('/signup');
      return;
    }
  }
  navigate('/signup');
}

form?.addEventListener('submit', (event) => {
  event.preventDefault();
  const original = sendBtn?.innerHTML;
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.innerHTML = '<span class="spinner" style="width:15px;height:15px;border-width:2px"></span>';
  }
  submitPrompt(promptEl?.value);
  setTimeout(() => {
    if (sendBtn && original) {
      sendBtn.disabled = false;
      sendBtn.innerHTML = original;
    }
  }, 1200);
});

promptEl?.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    form?.requestSubmit();
  }
});

/* ------------------------- Quick suggestions ------------------------- */
const quickPrompts = qs('#quick-prompts');
let ideaScores = {};

function renderQuickPrompts() {
  if (!quickPrompts) return;
  const ideas = pickIdeas({ count: 4, scores: ideaScores });
  quickPrompts.innerHTML = '';
  ideas.forEach((idea, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.prompt = idea.prompt;
    button.dataset.category = idea.c;
    button.textContent = idea.label;
    button.style.animationDelay = `${index * 45}ms`;
    quickPrompts.appendChild(button);
  });
}

renderQuickPrompts();

quickPrompts?.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-prompt]');
  if (!button || !promptEl) return;

  promptEl.value = button.dataset.prompt || '';
  autoGrow();
  promptEl.focus();

  recordPick({ prompt: button.dataset.prompt, c: button.dataset.category });
  renderQuickPrompts();
});

/* Signed-in visitors get suggestions shaped by their recent chat titles.
   Guests keep the purely local behaviour, so no extra request is made. */
async function personalizePrompts() {
  try {
    const { chats } = await api('/api/chats');
    const scores = behaviorFromChats(chats);
    if (!Object.keys(scores).length) return;
    ideaScores = scores;
    renderQuickPrompts();
  } catch {
    /* No chat history yet — the random row is already on screen. */
  }
}

/* ------------------------------ Card tilt ---------------------------- */
if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  qsa('[data-tilt]').forEach((card) => {
    card.addEventListener('pointermove', (event) => {
      const rect = card.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      card.style.setProperty('--mx', `${x * 100}%`);
      card.style.setProperty('--my', `${y * 100}%`);
      card.style.transform = `translateY(-5px) rotateX(${(0.5 - y) * 4}deg) rotateY(${(x - 0.5) * 4}deg)`;
    });
    card.addEventListener('pointerleave', () => {
      card.style.transform = '';
    });
  });
}

/* -------------------------------- Misc ------------------------------ */
const params = new URLSearchParams(window.location.search);
if (params.get('loggedout') === '1') {
  toast('You have been signed out.', 'success');
  history.replaceState(null, '', '/');
}

loadSite();
syncHeaderAuth();
