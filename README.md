# Garden planner

Lay out wooden planters on a plan of your garden, see them from above and in 3D, and get a shopping and cutting list with the least offcuts. Runs entirely in the browser. Plans are saved as `.garden.json` files, or shared as a link that holds the whole plan.

    npm install
    npm run dev
    npm test
    npm run build

Everything is derived from one plan object (`src/model.ts`). `src/parts.ts` turns each planter into pieces of wood, which the 3D view draws and `src/cuts.ts` packs into the boards you can buy.

`src/drawings.ts` draws the PDF's sheets from the same pieces, and `src/pdf.ts` writes the file. Its fonts (`public/fonts/pdf`) are static TrueType cuts of the web fonts.

`src/walls.ts` handles walls whose top isn't level. In 3D, what is seen of a wall can be cut at 1.3 m while its shadow stays whole.

`src/sun-hours.ts` counts the direct sun on each planter's soil, by looking towards the sun from spots on the bed every ten minutes.

`src/sun.ts` works out where the sun is over Wavre, Belgium, for any day and time, and `src/sun-view.ts` holds the sliders. North is part of the plan (`site.north`).

Real garden plans and photos go in `private/`, which git ignores.

The Open Graph image (`public/og.png`) is a 1200 × 630 screenshot of `/og/index.html` on the dev server.
