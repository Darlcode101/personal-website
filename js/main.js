const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// LinkedIn-style durations ("1 yr 3 mos"), counted inclusively up to this month.
document.querySelectorAll("[data-start]").forEach((el) => {
  const now = new Date();
  const [y0, m0] = el.dataset.start.split("-").map(Number);
  const [y1, m1] = el.dataset.end ? el.dataset.end.split("-").map(Number) : [now.getFullYear(), now.getMonth() + 1];
  const months = Math.max(1, (y1 - y0) * 12 + (m1 - m0) + 1);
  const y = Math.floor(months / 12), m = months % 12;
  const parts = [y && `${y} yr${y > 1 ? "s" : ""}`, m && `${m} mo${m > 1 ? "s" : ""}`].filter(Boolean);
  el.textContent = "\u00b7 " + parts.join(" ");
});

// Shared with js/terrain.js: how far through the flight the visitor is (0..1).
window.flight = { p: 0 };

// Nav gets a backdrop once you've left the mountains.
const nav = document.querySelector(".nav");
const scene = document.querySelector(".scene");
let leaveAt = () => scene.offsetHeight * 0.75;
function updateNav() {
  nav.classList.toggle("is-solid", window.scrollY > leaveAt());
}
window.addEventListener("scroll", updateNav, { passive: true });
updateNav();

// The climber on the K2 profile goes to the camp you're reading; it starts
// at the highest camp occupied now.
const climber = document.querySelector(".k2-climber");
if (climber) {
  const camps = new Map();
  document.querySelectorAll(".k2-camp").forEach((g) => {
    const m = g.transform.baseVal.consolidate().matrix;
    camps.set(g.dataset.camp, { g, x: m.e, y: m.f });
  });
  const goTo = (key) => {
    const c = camps.get(key);
    if (!c) return;
    climber.style.transform = `translate(${c.x}px, ${c.y}px)`;
    camps.forEach((o) => o.g.classList.toggle("is-active", o === c));
  };
  goTo(document.querySelector(".camp.is-current")?.dataset.camp);
  const seen = new IntersectionObserver((entries) => {
    entries.forEach((e) => e.isIntersecting && goTo(e.target.dataset.camp));
  }, { rootMargin: "-45% 0px -45% 0px" });
  document.querySelectorAll(".camp[data-camp]").forEach((li) => seen.observe(li));
}

if (!prefersReducedMotion && window.gsap && window.ScrollTrigger) {
  gsap.registerPlugin(ScrollTrigger);
  ScrollTrigger.config({ ignoreMobileResize: true });

  gsap.from(".scene-title > *", { opacity: 0, y: 30, duration: 1.4, delay: 0.3, ease: "power3.out", stagger: 0.14 });

  // The flight. The scene is pinned while you scroll, and scroll drives the
  // camera in js/terrain.js up the Godwin-Austen glacier and past K2.
  const title = document.querySelector(".scene-title");
  const cue = document.querySelector(".scroll-cue");
  const clamp01 = gsap.utils.clamp(0, 1);

  function render(p) {
    window.flight.p = p;
    title.style.opacity = 1 - clamp01(p / 0.14);
    title.style.transform = `translateY(${(-p * 160).toFixed(1)}px)`;
    cue.style.opacity = 1 - clamp01(p * 12);
  }

  // Ease toward the scroll position each frame so the flight glides instead
  // of stepping with every wheel tick.
  let target = 0;
  let current = 0;
  const flight = ScrollTrigger.create({
    trigger: scene,
    start: "top top",
    end: "+=320%",
    pin: true,
    anticipatePin: 1,
    onUpdate: (self) => { target = self.progress; },
    onRefresh: (self) => { target = current = self.progress; render(current); },
  });
  leaveAt = () => flight.end - 80;
  render(0);
  gsap.ticker.add(() => {
    if (current === target) return;
    current += (target - current) * 0.08;
    if (Math.abs(target - current) < 0.0002) current = target;
    render(current);
  });

  // Arriving at "me": the portrait rises into place as the About section
  // slides up over the end of the flight.
  gsap.from(".portrait", {
    y: 90,
    opacity: 0,
    ease: "power2.out",
    scrollTrigger: { trigger: ".portrait", start: "top 100%", end: "top 50%", scrub: 0.6 },
  });
  gsap.fromTo(".portrait img", { yPercent: -6 }, {
    yPercent: 0,
    ease: "none",
    scrollTrigger: { trigger: ".about", start: "top bottom", end: "bottom top", scrub: true },
  });

  // The route plays in order: a camp shows up only once the rope from the
  // camp above has reached it, and hides again if you scroll back up past
  // that point. The first camp just fades in.
  const route = gsap.utils.toArray(".route .camp");
  const shows = route.map((li) =>
    gsap.from(li.querySelectorAll(".camp-mark svg, .camp-alt, .camp-body"), {
      opacity: 0,
      y: 30,
      duration: 0.7,
      ease: "power3.out",
      stagger: 0.08,
      paused: true,
    })
  );
  if (route.length) {
    ScrollTrigger.create({
      trigger: route[0],
      start: "top 85%",
      onEnter: () => shows[0].play(),
      onLeaveBack: () => shows[0].reverse(),
    });
  }
  route.forEach((li, i) => {
    const line = li.querySelector(".camp-line");
    if (!line) return;
    const next = route[i + 1];
    gsap.from(line, {
      scaleY: 0,
      ease: "none",
      // ends as the rope reaches the next camp's marker
      scrollTrigger: next
        ? { trigger: li, start: "top 65%", endTrigger: next, end: "top 70%", scrub: 0.5 }
        : { trigger: li, start: "top 65%", end: "bottom 55%", scrub: 0.5 },
      onUpdate() {
        if (!next) return;
        const show = shows[i + 1];
        if (this.progress() > 0.98) show.play();
        else show.reverse();
      },
    });
  });

  // Text reveals for each section.
  gsap.utils.toArray(".about-text > .label, .about-text > h2, .about-list li, main section > .label, main section > h2, .route-note, .project, .skills-hackathons > div, .contact-links").forEach((el) => {
    gsap.from(el, {
      opacity: 0,
      y: 40,
      duration: 0.9,
      ease: "power3.out",
      scrollTrigger: { trigger: el, start: "top 88%" },
    });
  });

  // Hobby photos drift at slightly different speeds.
  gsap.utils.toArray(".hobby-photo").forEach((el) => {
    const speed = parseFloat(el.dataset.speed);
    gsap.fromTo(el, { y: -speed }, {
      y: speed,
      ease: "none",
      scrollTrigger: { trigger: ".hobbies", start: "top bottom", end: "bottom top", scrub: true },
    });
  });

  window.addEventListener("load", () => ScrollTrigger.refresh());
}
