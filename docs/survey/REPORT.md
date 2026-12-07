# Street View survey of the tour area (2026-12-07)

Area: the outline in `data/zone.json` (South Campus up to Durgabai Deshmukh South Campus metro).
Sources: Google Street View, Google Maps place names, and one user photo sphere. These were used
as visual reference only. No imagery is stored in the repository, and road and building geometry
still comes from OpenStreetMap.

## Coverage

| Where | Imagery | Notes |
|---|---|---|
| Benito Juarez Marg at S Campus Rd (main gate) | Street View, Oct 2025 | the only Street View inside the outline's south tip |
| Mahatma Gandhi Rd at the metro end | Street View, May 2022 | outside the gate; the gate itself is not in frame |
| Inside the campus | none | Street View does not drive the campus roads |
| Near the South Campus Library | photo sphere, Apr 2022 | dense Ridge woodland of thin, crooked kikar (Prosopis) |

## Found and built (`web/world/landmarks.js`)

**Main gate** (OSM gate node 28.583355, 77.164258)
- Delhi University pylon sign. It is deep blue and about 4.3 m tall, with a slanted top, a
  white inset border and white lettering: दिल्ली विश्वविद्यालय / साउथ कैम्पस / Delhi University / South Campus.
  An emblem sits at the top. It is not reproduced; a plain ring stands in for it.
- Black steel bar gates between white plastered pillars, with a guard at the gate.
- A single-storey white plastered police building with peeling plaster. It carries a white board
  with a red border and red text: "Police Booth, PS South Campus / South West District New Delhi".
  The building is not in OSM, so only the board is placed, on posts.
- On Benito Juarez Marg: black-and-white striped median kerbs, a traffic signal, red and grey
  tiled footpaths, and a heavy tree canopy over the road.

**Metro end** (OSM gate nodes 28.590387, 77.168292 and 28.590170, 77.168423)
- A DTC bus stop with a shelter. The red CNG buses and the elevated metro viaduct are visible.
- A food cart with a striped umbrella, a blue tarp and a red menu board in Hindi.
- Two weathered metal booths (one a DTC helpline booth), twin blue and green dustbins on a stand,
  and a hand pump.
- The gate here was not visible, so it uses the same design as the main gate, sign included.

**Names** (from Google Maps). Each one was checked against OSM: Bamboo Hut matched within 0.6 m,
UDSC Cafeteria within 5 m.
- Renamed: Library Building → South Campus Library; Health centre → WUS Health Centre;
  Managment Block → Management Block; Geetanjali hostel → Geetanjali Hostel (Women's)
- Added: University of Delhi South Campus, Duwa Building, Animal House, Department of
  Biochemistry, Department of Financial Studies, EV charging, Police Booth
- Left out: Basketball Court, which is just outside the outline.

## Kikar woodland (`web/world/kikar.js`)
Trees standing at least 7 m from roads and 5 m from buildings, and no taller than 10.5 m in the
canopy map, are now kikar (Prosopis juliflora). That covers the woodland and the belt outside the
wall: 2,626 of 3,789 trees. Four variants are generated in code, each with thin crooked stems,
near-horizontal branches with drooping tips, and an open crown of small leaf plates
(about 370 to 1,000 triangles each). Trees along roads and next to buildings keep the planted look.

## Not done yet
- Striped median kerbs on Benito Juarez Marg, and tiled footpaths
- The police-booth building itself, with its peeling plaster
- Buildings inside the campus: Street View cannot see them, so this needs photos
