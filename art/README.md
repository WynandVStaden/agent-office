# Office art (Blender build scripts)

The worker and furniture sprite sheets in `public/art/` are made by these scripts in Blender. Everything is built from code: there are no hand-edited `.blend` files to keep. The page loads the finished PNG and JSON files. Things that change while the page runs (monitor glow, screen glyphs, lighting, labels, link lines, flames) are drawn in code, not baked into the sheets.

Tested with **Blender 5.3.1** on macOS. Run it headless from the repo root:

```sh
BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
$BLENDER -b --python art/build_characters.py    # slow (minutes): 11 outfits x 4 hairs x 68 frames, 1x + 2x
$BLENDER -b --python art/build_furniture.py     # under a minute
$BLENDER -b --python art/build_characters_life.py   # ~3 minutes: break, playground and desk-touch animations
$BLENDER -b --python art/build_lounge.py        # about ten seconds: lounge, playground, the cat
```

Quick looks that do **not** overwrite the served files:

```sh
$BLENDER -b --python art/build_characters.py -- --quick                     # 3 outfits -> art/tmp/quick/
$BLENDER -b --python art/build_furniture.py  -- --only=cub_back,desk_up     # chosen sprites -> art/tmp/partial/
```

Set `ART_OUT=/some/dir` to send a full build somewhere other than `public/art/`.

## Scripts

| Script | Makes |
| --- | --- |
| `lib_render.py` | Shared pipeline, imported by all builders. Sets up a fresh EEVEE scene: orthographic camera at 40 degrees elevation, sun, 3-band flat toon materials, 1 px ink outline. Renders at 4x, snaps every pixel to an exact palette colour, downsamples, adds a 1 px ink ring, then trims and packs frames into sheets (`Packer`). Sets `OUT` (= `public/art/`) and `TMP` (= `art/tmp/`). |
| `lib_props.py` | Shared by the two furniture builders: the sprite registry (`with S("name", ...) as s:`), common materials and part builders, seamless floor tiles, and `build()`, which renders, crops, measures named points and colours, packs the sheets and writes the JSON. |
| `build_characters.py` | `public/art/characters/<outfit>_{1x,2x}.png` for the 11 outfits (research, frontend, backend, data, qa, security, review, docs, ops, general, lead). Each holds 4 hair shapes (short, bob, bun, curly) x 68 frames (walk, sit/type/read, stand up, carry box/folder, fire/hire poses and more). Also `characters/chairs_{1x,2x}.png` (chair layers drawn behind and in front of a seated worker) and `public/art/characters.json`. |
| `build_characters_life.py` | `public/art/characters/life_<outfit>_{1x,2x}.png` (indexed colour) and `public/art/characters_life.json`: 19 more animations for the same people (sofa, sleep, coffee, ping-pong, arcade, reading, beanbag with laptop, cheer, wave, stretch, and seated waves, sips, stretches and cheers). It imports the rig from `build_characters.py`. The JSON is compact: `sections["outfit/hair"]["2x"]` is one flat list of x, y, w, h, ox, oy per entry of `frameNames`; `anims.<name>.seq` is the order the frames play in. `-- --anims=sip,cheer` renders only those to `art/tmp/quick/`. |
| `build_furniture.py` | `public/art/furniture_{1x,2x}.png` and `public/art/furniture.json`: 73 sprites (cubicle parts, desks, monitors, chairs, review table, lead office, door, cabinets, plants, server rack, wall and floor tiles and more), with draw-order compositions (`cubicle_up`, `cubicle_down`, `cubicle_empty_up`, `review`, `lead_up`, `lead_down`, `door`) and animations (`plant`, `smoke`, `door`, `leadDoor`, `filing`). |
| `build_lounge.py` | `public/art/lounge_{1x,2x}.png` and `lounge.json`: sofas, coffee bar, tv, jukebox, arcade, table tennis, beanbags, toys, rugs, warm walls, door and floors. `public/art/cat_{1x,2x}.png` and `cat.json`: the office cat (walk, sit, sleep, stretch). Same JSON format as `furniture.json`; what moves or glows is drawn by `public/sprites/lounge.js`. |

The builders also save a `.blend` scene next to the scripts (`art/characters_scene.blend`, `art/furniture_scene.blend`) for inspecting in Blender. These files are gitignored, like `art/tmp/`.

## Output format (short)

- Paths inside the JSON files are relative to `public/art/`, so the page loads `"/art/" + path`.
- `characters.json`: `cell` is `{ "1x": [48, 60], "2x": [96, 120] }`. Frames are trimmed: draw each one at cell origin + `ox`/`oy`. The `anchor` is the feet point (seat point when sitting). It also holds `head` points, `anims`, `frameNames`, `chairs`, and `swap` tables for changing skin and hair colours at runtime by exact RGB.
- `furniture.json`: `sheets` uses keys `"1"`/`"2"` (not `"1x"`/`"2x"`). Each sprite has an anchor, the pixel where its world origin lands. Points such as the seat, screen rects, LED spots and desk-prop slots are offsets from the anchor. `conventions` inside the file explains the rest.
- Draw only at whole-number zoom with `imageSmoothingEnabled = false`. Use the 2x sheets when the zoom is 2 or more. The 2x sheets are rendered natively, not upscaled from 1x.

The scripts came from the art lab (`~/gg/agent-office-art-lab`). Its preview pages (`characters.html`, `furniture.html`) show how to draw the sheets correctly. They were not copied here.
