# Campus buildings from web photos (2026-12-07)

Photos were looked at in the browser as reference only. Nothing was downloaded and no image
is stored in the repository. Every texture in the game is generated in code.

## Sources

| Source | What it shows |
|---|---|
| gh.du.ac.in (Geetanjali Hostel site) | entrance, walls, lawn |
| biochem.du.ac.in (Department of Biochemistry) | the Bimal K. Bachhawat Block entrance; group photo at the stone campus sign |
| mfc.edu/campus-tour (Department of Financial Studies, virtual campus tour) | Arts Faculty, the campus stone sign, lawns |
| MIT Libraries, Aga Khan Visual Archive, "South Campus" | architect Satish Grover, concrete and masonry, exterior 1985 |
| Google Images | the same DFS and DU Beat photos |

## What the campus looks like

The campus was moved to Benito Juarez Marg in 1984 and designed by **Satish Grover**. It has:
- exposed, board-formed **grey concrete frames**: columns, slab bands and deep sunshades
- **random-rubble walls of Delhi quartzite** filling the frames: grey stones, some rust-brown,
  with cement pointing
- punched or ribbon windows set under concrete chhajjas, and flat roofs with concrete parapets
- stair towers clad in stone (Arts Faculty)
- a few buff-plastered buildings (the cafeteria / auditorium block, with a curved colonnade of
  slender piers and a round window)
- red sandstone paving, clipped hedges, lawns with garden lamps, and kikar woodland everywhere
  else

The game had built every generic campus building in **red brick**, which the campus does not
use.

## Built

- **Every generic campus building** (campus.glb `buildings_brick`) is re-skinned at runtime
  (`web/world/campusStyle.js`). Rubble stone sits inside a concrete pier-and-slab frame, with
  windows under a sunshade and above a sill. The windows sit where the night glow expects them.
  Parapets and roofs are concrete grey, and so is the minimap.
  A normal map drawn from the same stones (a height pass of the same random layout) gives the
  walls relief: stones stand proud of the mortar, windows sit back, and sunshades and sills project.
- **Geetanjali Hostel (Women's)**: rubble-stone walls. A red band with white "GEETANJALI
  HOSTEL" lettering and a canopy goes over the road-facing wall, as at the real entrance.
- **Department of Biochemistry**: the "BIMAL K. BACHHAWAT BLOCK" board (black on white) and a
  canopy.
- **"University of Delhi South Campus" stone sign** by the Google Maps campus pin: a grey rubble
  wall on a stone plinth with a cream plaque and a planter in front. The emblem is a plain ring.
- Already modelled from photos before this survey: Arts Block, South Campus Library, UDSC
  Cafeteria.

## No photos found

Bamboo Hut, WUS Health Centre, Management Block, Animal House and Duwa Building. Web searches
and their Google Maps pages had no pictures, so they share the general campus style and their
labels. Photos of them would let each one be modelled.
