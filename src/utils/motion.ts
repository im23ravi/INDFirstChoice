const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** Marks the header's cart icon, where the product photo lands. */
export const CART_ICON_ID = 'header-cart-icon';

export function motionAllowed(): boolean {
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let revealObserver: IntersectionObserver | undefined;

function getRevealObserver(): IntersectionObserver {
  revealObserver ??= new IntersectionObserver(
    (entries, observer) => {
      entries
        .filter((entry) => entry.isIntersecting)
        .forEach((entry, idx) => {
          const el = entry.target as HTMLElement;
          observer.unobserve(el);
          el.style.opacity = '';
          el.animate(
            [
              { opacity: 0, transform: 'translateY(18px)' },
              { opacity: 1, transform: 'none' },
            ],
            // Cards that come into view together follow each other
            { duration: 450, delay: Math.min(idx, 5) * 60, easing: EASE_OUT, fill: 'backwards' },
          );
        });
    },
    { rootMargin: '0px 0px -30px 0px' },
  );
  return revealObserver;
}

/** Ref callback: the element rises into place the first time it is scrolled into view. */
export function revealOnScroll(el: HTMLElement | null) {
  if (!el || !motionAllowed()) return;
  el.style.opacity = '0';
  const observer = getRevealObserver();
  observer.observe(el);
  return () => observer.unobserve(el);
}

/** A short hop, for the cart badge when its number goes up. */
export function bounce(el: HTMLElement | null) {
  if (!el || !motionAllowed()) return;
  el.animate(
    [
      { transform: 'scale(1)' },
      { transform: 'translateY(-5px) scale(1.5)', offset: 0.35 },
      { transform: 'scale(0.9)', offset: 0.7 },
      { transform: 'scale(1)' },
    ],
    { duration: 450, easing: 'ease-out' },
  );
}

/**
 * Flies a copy of the product photo into the header's cart icon.
 * Returns null when there is nothing to animate, otherwise a promise that resolves on landing.
 */
export function flyToCart(photo: HTMLImageElement | null | undefined): Promise<void> | null {
  const cartIcon = document.getElementById(CART_ICON_ID);
  if (!photo || !cartIcon || !motionAllowed()) return null;

  const from = photo.getBoundingClientRect();
  const to = cartIcon.getBoundingClientRect();
  const size = Math.min(from.width, from.height, 220);
  if (size === 0) return null;

  // On a phone the photo can be scrolled away by the time the button is pressed
  const photoCentreY = from.top + from.height / 2;
  const onScreen = photoCentreY > 0 && photoCentreY < window.innerHeight;
  const startX = from.left + from.width / 2;
  const startY = onScreen ? photoCentreY : window.innerHeight / 2;
  const dx = to.left + to.width / 2 - startX;
  const dy = to.top + to.height / 2 - startY;
  // The path bends upwards on the way, but not past the top of the screen
  const bendY = Math.max(dy * 0.7 - 30, size * 0.275 + 8 - startY);

  const flyer = document.createElement('img');
  flyer.referrerPolicy = 'no-referrer';
  flyer.src = photo.currentSrc || photo.src;
  flyer.alt = '';
  flyer.setAttribute('aria-hidden', 'true');
  Object.assign(flyer.style, {
    position: 'fixed',
    left: `${startX - size / 2}px`,
    top: `${startY - size / 2}px`,
    width: `${size}px`,
    height: `${size}px`,
    objectFit: 'contain',
    background: '#fff',
    borderRadius: '12px',
    boxShadow: '0 10px 30px rgb(16 20 25 / 0.25)',
    pointerEvents: 'none',
    zIndex: '60',
  });
  document.body.appendChild(flyer);

  const flight = flyer.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: `translate(${dx * 0.45}px, ${bendY}px) scale(0.55)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${dx}px, ${dy}px) scale(${20 / size})`, opacity: 0.6 },
    ],
    { duration: 650, easing: 'cubic-bezier(0.45, 0, 0.4, 1)', fill: 'forwards' },
  );
  return flight.finished.then(
    () => flyer.remove(),
    () => flyer.remove(),
  );
}
