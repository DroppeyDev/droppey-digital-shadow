# Droppey · Digital shadow

A browser-based digital shadow of a warehouse picking floor: Droplets, pickers, packers and a forklift, with Droppey Mind checking every job and closing it only with proof. Everything is simulated, not connected to real robots.

- Live: https://droppeydev.github.io/droppey-digital-shadow/
- ▶ Watch: a guided film of the floor (the same shots as the LinkedIn video)
- Build: `npx esbuild source/main.js --bundle --format=esm --minify --outfile=app.js` (deps: three, @dimforge/rapier3d-compat)
