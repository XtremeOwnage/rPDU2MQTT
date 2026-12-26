---
title: Kiosk
---

# Kiosk

Full-screen, read-only views for a wall display. No navigation or controls. Updates live.

Set up under **System › Kiosk**.

![Kiosk page](../assets/screenshots/kiosk-settings.webp)

Each row is a view with its address. **Copy** copies the address. The checkbox turns the view on or off. **Settings** opens its options. Press **Save** to apply changes; open displays pick them up within 30 seconds.

**Add view** adds another view of any type, for example one per floor.

## Addresses

| URL | Opens |
| --- | --- |
| `/kiosk` | The first view that is on |
| `/kiosk/{address}` | One view |
| `?theme=dark`, `?theme=light` | Added to either, replaces the view's theme |

## View types

| Type | Shows |
| --- | --- |
| Overview | Power between Solar, Grid, Battery and Home, battery charge, net self-produced today, the last 24 hours, the largest loads |
| Sankey, Sunburst, Treemap, Map | The [Flow](../energy-flow/flow.md) page's diagrams |
| Solar Array | Panels by string and MPPT. Needs the **Tigo TAP** plugin |
| Floor Plan | One floor, shaded by power or energy. Needs the **Locations** plugin |

![Overview](../assets/screenshots/kiosk.webp)

![Map](../assets/screenshots/kiosk-map.webp)

## Options

| Option | Views | Effect |
| --- | --- | --- |
| Name, Address | All | Title in the header, and the end of the URL |
| Require sign-in | All | Off: anyone who can reach the GUI can open the view, read-only |
| Theme | All | System, dark or light |
| Header | All | Title, alerts from **Status**, clock |
| Measurement | Diagrams | Power, energy today, cost today, apparent power or current |
| Start at | Diagrams | Draws one node and what it feeds |
| Unmeasured load, Moving flow | Diagrams | Same as Flow's **View** menu |
| Sources, Destinations | Sunburst, Treemap | Draws both halves, or one filling the screen |
| Hide, Hide under | Diagrams | Leaves out empty, no-data or small nodes. **Adaptive** leaves out the smallest nodes, up to 5% of the total, only when the text would not fit at its set size |
| Routing | Sankey | Curved or wiring |
| Direction | Map | Vertical, horizontal, or auto for whichever is larger on the display |
| Expanded groups | Diagrams | Groups drawn as their members. **All** includes groups added later |
| Text size | Diagrams, Floor Plan | 50 to 300% |
| Reading | Solar Array | Power, volts, amps, temperature or deviation |
| Floor, Shade by, Wiring, Sizes | Floor Plan | Same as the Floor Plans page |
| Outdoor areas, Items | Floor Plan | Rooms and item types to draw. The plan is enlarged to what is left |

## Without signing in

Turn off **Require sign-in** on the view, or add the display's address under [Trusted networks](gui.md#trusted-networks).
