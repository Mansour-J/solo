// The tour on the product page: turns the plain row of screenshots into a 3D carousel you can swipe, drag,
// click, or move with the arrow keys. Without this script the row still scrolls.
/* global document, IntersectionObserver */
const tour = document.getElementById('tour');
const stage = tour.querySelector('.stage');
const slides = [...tour.querySelectorAll('.slides li')];
const jumps = [...tour.querySelectorAll('.jump button')];
const steps = [...tour.querySelectorAll('.step')];
const zoom = tour.querySelector('.zoom');
const starts = jumps.map((b) => slides.findIndex((s) => s.dataset.name === b.dataset.to));
const last = slides.length - 1;
/** How many slides show on each side of the current one; the rest aren't rendered, so they don't load yet. */
const SIDE = 3;
let current = 0;

const clamp = (n) => Math.max(0, Math.min(last, n));

/** Places the slides around `at`, which is between two slides during a drag. */
function place(at) {
  slides.forEach((slide, i) => {
    const d = i - at;
    const away = Math.abs(d);
    const near = Math.max(-1, Math.min(1, d));
    slide.hidden = away > SIDE + 0.5;
    if (slide.hidden) return;
    const x = near * 54 + (d - near) * 22;
    slide.style.transform = `translateX(${x}%) translateZ(${-away * 190}px) rotateY(${-near * 38}deg)`;
    slide.style.opacity = away > SIDE - 0.5 ? 0 : 1;
    slide.style.filter = away < 0.01 ? 'none' : `brightness(${1 - Math.min(away, 3) * 0.2})`;
    slide.style.zIndex = 50 - Math.round(away * 2);
  });
}

function go(to) {
  current = clamp(to);
  place(current);
  slides.forEach((slide, i) => {
    slide.classList.toggle('current', i === current);
    // The slides at the sides can be clicked, but the keyboard and screen readers get the current one.
    slide.querySelector('a').tabIndex = i === current ? 0 : -1;
    slide.ariaHidden = i === current ? null : 'true';
  });
  const slide = slides[current];
  tour.querySelector('.count').textContent = `${current + 1} of ${slides.length}`;
  tour.querySelector('.now h3').textContent = slide.querySelector('h3').textContent;
  tour.querySelector('.now .text').textContent = slide.querySelector('.say p').textContent;
  steps[0].disabled = current === 0;
  steps[1].disabled = current === last;
  const group = starts.findLastIndex((s) => s <= current);
  jumps.forEach((button, i) => {
    if (i !== group) return button.removeAttribute('aria-current');
    if (button.hasAttribute('aria-current')) return;
    button.setAttribute('aria-current', 'true');
    const row = button.parentElement;
    row.scrollTo({ left: button.offsetLeft - (row.clientWidth - button.offsetWidth) / 2 });
  });
}

steps.forEach((button) => button.addEventListener('click', () => go(current + Number(button.dataset.step))));
jumps.forEach((button, i) => button.addEventListener('click', () => go(starts[i])));
// The arrow keys work whenever the carousel is on screen, unless something elsewhere on the page has the focus.
let onScreen = false;
new IntersectionObserver(([entry]) => (onScreen = entry.isIntersecting), { threshold: 0.25 }).observe(stage);
document.addEventListener('keydown', (event) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!step || zoom.open || event.altKey || event.ctrlKey || event.metaKey) return;
  const focused = document.activeElement;
  if (!tour.contains(focused) && !(onScreen && focused === document.body)) return;
  event.preventDefault();
  const onSlide = stage.contains(document.activeElement);
  go(current + step);
  if (onSlide) slides[current].querySelector('a').focus({ preventScroll: true });
});

// Dragging and swiping. Vertical swipes still scroll the page (touch-action in style.css).
let drag = null;
let dragged = false;
stage.addEventListener('pointerdown', (event) => {
  dragged = false;
  if (event.button === 0 && event.isPrimary) drag = { x: event.clientX, time: event.timeStamp, from: current, at: current };
});
stage.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const moved = event.clientX - drag.x;
  if (!dragged) {
    if (Math.abs(moved) < 8) return;
    dragged = true;
    stage.setPointerCapture(event.pointerId);
    stage.classList.add('drag');
  }
  drag.at = Math.max(-0.3, Math.min(last + 0.3, drag.from - moved / (slides[current].offsetWidth * 0.6)));
  place(drag.at);
});
function drop(event) {
  if (!drag) return;
  const { x, time, from, at } = drag;
  drag = null;
  stage.classList.remove('drag');
  if (!dragged) return;
  // A quick flick moves on even if it was short.
  const moved = event.clientX - x;
  const flick = event.type === 'pointerup' && event.timeStamp - time < 300 && Math.abs(moved) > 24;
  const to = Math.round(at);
  go(flick && to === from ? from - Math.sign(moved) : to);
}
stage.addEventListener('pointerup', drop);
stage.addEventListener('pointercancel', drop);
stage.addEventListener('dragstart', (event) => event.preventDefault());

// The current slide opens full size; one at the side comes to the front.
stage.addEventListener('click', (event) => {
  const slide = event.target.closest('li');
  if (event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  if (dragged || !slide) return;
  const index = slides.indexOf(slide);
  if (index !== current) return go(index);
  const shown = slide.querySelector('img');
  const image = zoom.querySelector('img');
  image.src = shown.currentSrc || shown.src;
  image.alt = shown.alt;
  zoom.showModal();
});
zoom.addEventListener('click', () => zoom.close());

tour.classList.add('on');
tour.querySelector('.jump').hidden = false;
tour.querySelector('.panel').hidden = false;
go(starts[0] + slides.findIndex((s) => s.dataset.name === 'dashboard'));
