# Personal Website — Project Guidelines

## Objective

A personal site that works as three things at once:
1. **Portfolio/resume** — skills, experience, background, contact
2. **Project showcase** — highlight projects with short writeups and links
3. **About-me hub** — a landing page that ties it together and points people (recruiters, collaborators, friends) to the right place

## Tech stack

- **Plain HTML/CSS/JS** — no framework, no build step
- **GSAP** for animation (scroll-triggered reveals, transitions, interactive touches) — loaded via CDN
- **three.js** (ES module from jsDelivr) for the 3D K2 landing scene only
- Deployed on **GitHub Pages**

Rationale: no build tooling to maintain, deploys by pushing to a `gh-pages` branch (or `/docs` folder / GitHub Actions), and GSAP gives strong animation without a framework's overhead. Revisit only if the site outgrows this (e.g. needs a CMS or dynamic content).

## Structure

```
personal-website/
  index.html          # single page: mountain scene, then all sections
  css/
    style.css
  js/
    main.js           # pins the scene, smooths scroll into window.flight.p, reveals
    terrain.js        # WebGL K2: terrain mesh, shaders, sky, scroll-driven camera
  assets/
    terrain/          # generated: k2-height.png (+ .json), k2-shade.jpg (baked light), k2-flow.png (glacier flow)
    topo.svg          # Matterhorn-style contour lines behind Projects (generated)
    logos/            # organisation logos for Experience: BNY (Wikimedia Commons), Swiss Armed
                      # Forces 2023 shield (cropped from Wikimedia's Swiss_army_logo_2023_claim_de.svg),
                      # Lancaster shield (lancaster.ac.uk), Ghosal lion (ghosal.fund)
    images/
      about.jpg        # portrait in About
      hero.jpg         # mountaineering photo (Hobbies)
      ski-touring.jpg  # Hobbies
      trail-running.jpg # Hobbies
  tools/
    build_terrain.py  # elevation tiles -> assets/terrain (heights, shadows, AO, curvature)
    gen_topo.py       # regenerates assets/topo.svg
    gen_profile.py    # K2 profile beside the Experience route (writes into index.html)
  GUIDELINES.md
```

Generated assets are never hand-edited: change the tool and rerun it.

- `assets/terrain` comes from 25 AWS Terrain Tiles (terrarium PNGs, zoom 12, x 2916-2920, y 1608-1612; SRTM via Mapzen/Tilezen, credited in the footer). The tiles aren't in the repo; fetch them into a folder and run `python3 -I tools/build_terrain.py <tiles-dir> assets/terrain`. The build cleans SRTM void-fill damage (spikes, closed pits like the old 600 m hole on K2's south face, and open scoops on the high faces) before baking. Sun direction is `SUN_AZ`/`SUN_EL` there; it is written into the JSON, which `terrain.js` reads, so shadows and shading always agree. The padding and edge falloff are duplicated in both files and must stay identical.
- `python3 tools/gen_topo.py assets` regenerates the contours.
- `python3 -I tools/gen_profile.py` redraws the K2 profile in Experience from `assets/terrain` and writes it between the `k2-profile` markers in `index.html`.
- When changing JS/CSS, bump the `?v=` query on the three asset links in `index.html` so browsers don't serve stale copies.
- Keep photos at most 1600px on the long edge (`sips -Z 1600`).

Keep it flat and simple until there's a real reason to split further.

## Design principles

- **Animation should support content, not distract from it** — motion on scroll/hover to guide attention, not decoration for its own sake
- **Fast and lightweight** — no unnecessary dependencies; GSAP is the one animation library, loaded from CDN
- **Responsive** — most visitors (recruiters especially) will check on a phone at some point
- **Accessible** — respect `prefers-reduced-motion`, sufficient contrast, semantic HTML

## Visual direction

Daytime golden hour in the Karakoram, rendered from real elevation data: the opening scene is the actual K2 massif in 3D (WebGL), no illustrated foreground. It is pinned while you scroll and the camera flies from Concordia up the Godwin-Austen glacier, past K2's east flank and round until K2 stands in front of the low sun, then the About section slides up over the last of the flight: its top is a fade from clear to the ground colour, so the mountain sinks into the page with no empty stretch, and the portrait's edges dissolve into the background. Snow, glacier and rock are chosen in the shader from slope, altitude and curvature; the glaciers are bare summer ice with medial moraines, ice sails, crevasses and (where steeper) seracs, all drawn along the baked flow direction and given relief by bump mapping; shadows and ambient occlusion are baked; fog and sky share one colour function so the horizon is seamless. No purple or indigo. If WebGL fails the scene falls back to `hero.jpg` (`.no-webgl`); under `prefers-reduced-motion` the scene isn't pinned and the camera holds still at the opening view. Photos have no arch frames; hobby photos are plain rectangles. Below that the page is editorial: Fraunces serif headings, Inter body, IBM Plex Mono for numbered labels, on a warm dark brown that matches the valley floor, with cream text and gold accents.

## Content sections

- Mountain scene (name, one-line tagline)
- 01 About (portrait + a short bullet list)
- 02 Experience (LinkedIn-style timeline drawn as a route up K2's Abruzzi Spur: each role is one of the route's real stops, newest/highest first: base camp (5,000 m) and Camps I–IV (6,050, 6,700, 7,200 and 7,600 m); the summit (8,611 m) is the goal on the profile, not a role, and camps not yet reached (`.is-ahead`) get a dashed rope. Set `REACHED` in `gen_profile.py` to the highest occupied camp; durations are computed in `main.js` from `data-start`/`data-end`. On wide screens a pinned K2 profile shows the route, and a marker moves to the camp being read. Each `.camp` needs a `data-camp` matching a camp in the profile)
- 03 Projects (numbered list: title, meta line, description, GitHub link or "Code private")
- 04 Hobbies (photos only, no captions)
- 05 Skills (grouped list) and 06 Hackathons (side by side, same list style)
- 07 Contact (email, GitHub, LinkedIn)

Never link or quote private repos; mark those projects "Code private".

## Out of scope for v1

- CMS or blog engine
- Backend/database
- User accounts or forms with persistence

## Deployment

GitHub Pages from the `main` branch root: https://darlcode101.github.io/personal-website/
