/* NovaAI — shared motion layer: curtain page transitions and button feedback. */

const MOTION_KEY = 'nova.motion';

/** True when the visitor has not asked for reduced motion. */
export function motionAllowed() {
  try {
    if (localStorage.getItem(MOTION_KEY) === 'reduce') return false;
  } catch {
    /* Storage can be blocked; fall back to the media query. */
  }
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function curtain() {
  return document.getElementById('page-curtain');
}

let navigating = false;
let restoreTimer = 0;

/**
 * Move to another page behind the curtain. With reduced motion the browser
 * simply navigates, so nothing animates.
 */
export function navigate(url) {
  if (!url || navigating) return;
  const target = String(url);

  if (!motionAllowed() || target.startsWith('#')) {
    window.location.href = target;
    return;
  }

  navigating = true;
  const node = curtain();
  let delay = 380;

  if (node) {
    // Restart the closing animation from the top so a click during the
    // opening reveal does not jump halfway through.
    node.querySelectorAll('.curtain-panel').forEach((panel) => {
      panel.style.animation = 'none';
    });
    void node.offsetWidth;
    node.querySelectorAll('.curtain-panel').forEach((panel) => {
      panel.style.animation = '';
    });
    node.classList.add('is-closing');
  } else {
    delay = 0;
  }

  window.setTimeout(() => {
    window.location.href = target;
  }, delay);

  // If a navigation is blocked (an extension, for example), reopen the page
  // instead of leaving the visitor behind a closed curtain.
  window.clearTimeout(restoreTimer);
  restoreTimer = window.setTimeout(() => {
    navigating = false;
    node?.classList.remove('is-closing');
  }, 1600);
}

function ripple(control, event) {
  const rect = control.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const size = Math.round(Math.max(rect.width, rect.height) * 1.7);
  const dot = document.createElement('span');
  dot.className = 'press-ripple';
  const clientX = event.clientX || rect.left + rect.width / 2;
  const clientY = event.clientY || rect.top + rect.height / 2;
  dot.style.left = `${clientX - rect.left - size / 2}px`;
  dot.style.top = `${clientY - rect.top - size / 2}px`;
  dot.style.width = `${size}px`;
  dot.style.height = `${size}px`;

  const position = window.getComputedStyle(control).position;
  if (position === 'static') control.classList.add('press-host');

  control.appendChild(dot);
  const clean = () => {
    dot.remove();
    if (position === 'static' && !control.querySelector('.press-ripple')) {
      control.classList.remove('press-host');
    }
  };
  dot.addEventListener('animationend', clean, { once: true });
  window.setTimeout(clean, 800);
}

/** Wire curtain navigation, link interception and press ripples. */
export function initMotion() {
  if (window.__novaMotion) return;
  window.__novaMotion = true;

  // Every internal link — Signup, Dashboard, nav items, footer links — leaves
  // behind the curtain. Modifier clicks and new tabs keep their normal feel.
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link) return;
    if (link.target && link.target !== '_self') return;
    if (link.hasAttribute('download')) return;

    const raw = link.getAttribute('href') || '';
    if (!raw || raw.startsWith('#') || /^(mailto|tel|javascript):/i.test(raw)) return;

    let url;
    try {
      url = new URL(link.href, window.location.href);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) return;
    // Same document anchor jumps should keep the browser behaviour.
    if (
      url.pathname === window.location.pathname &&
      url.search === window.location.search &&
      url.hash
    ) {
      return;
    }

    event.preventDefault();
    navigate(url.href);
  });

  // A soft ripple on every pressable control, including plain icon buttons.
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!motionAllowed()) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const control =
        event.target instanceof Element
          ? event.target.closest(
              'button, [role="button"], .btn, .icon-btn, .quick-prompts button'
            )
          : null;
      if (!control || control.disabled || control.getAttribute('aria-disabled') === 'true') {
        return;
      }
      ripple(control, event);
    },
    { passive: true }
  );

  // A gentle highlight for links that are not buttons.
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (!motionAllowed()) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!link || link.closest('button')) return;
      link.classList.add('is-pressing');
      const clean = () => link.classList.remove('is-pressing');
      link.addEventListener('pointerup', clean, { once: true });
      link.addEventListener('pointercancel', clean, { once: true });
      link.addEventListener('pointerleave', clean, { once: true });
    },
    { passive: true }
  );

  document.documentElement.classList.add('motion-ready');
}

initMotion();
