---
title: Floor plans
---

# Floor plans

**Energy Flow › Floor Plans**. Each floor at real size: rooms, outdoor zones, doors, windows, placed items and the cable runs between them. Rooms are shaded by what they draw. Part of the Locations plugin; places themselves are edited on [Locations](locations.md).

![Floor plan with wiring](../assets/screenshots/floor-plan.webp)

## View

| Control | |
| --- | --- |
| Floor | Pick site and floor |
| View / Edit | Mode |
| Power now / Today / This week | Room shading |
| Wiring | Show cable runs |
| Sizes | Wall lengths and floor areas |
| Show | Which kinds of item are drawn, the compass, and the **Network** layer (jacks, patch panels, switches and their cables) |
| Circuits (below the plan) | One chip per breaker with its item count. Click to highlight the circuit. |

=== "Today"

    ![Rooms shaded by today's energy](../assets/screenshots/floor-plan-today.webp)

=== "Circuit highlighted"

    ![Lights circuit highlighted](../assets/screenshots/floor-plan-circuit.webp)

Click an item for its circuit, meter, reading and what it is wired to.

=== "Appliance"

    ![Fridge selected](../assets/screenshots/floor-plan-item.webp)

=== "Panel"

    ![Main panel selected, listing every run from it](../assets/screenshots/floor-plan-panel.webp)

- A room with nothing metered is **unmetered** (hatched). A total missing a reading is **no data**.
- Rooms count toward their areas, floor and site.
- A circuit lists its metered devices and its unmetered remainder. Metered devices reading more than the circuit are flagged.

## Edit

![Floor plan editor](../assets/screenshots/floor-plan-edit.webp)

| Tool | Key | |
| --- | --- | --- |
| Select | V | Select, drag, box-select. Shift / Ctrl / ⌘-click toggles. Ctrl+A all. Arrows nudge. |
| Pan | H | Drag to pan |
| Room | R | Drag a rectangle, or **Add a room by size** |
| Outline | P | Click each corner; click the first to close |
| Wall | E | A wall on its own: click each end and bend, then the last point again |
| Outdoor | O | Yard, porch, patio, driveway, deck |
| Area | A | Area spanning rooms |
| Door / Window | D / W | Click a wall. Door, double, sliding, garage, window, opening |
| Item | I | Place an item |
| Wire | L | From the supply item, each bend, to the load item |
| Constrain | K | Join, on wall, in line, parallel, square, level, plumb, fixed length, angle |
| Measure | M | Measure, or set the scale from a known distance |

Keys: Ctrl+Z / Ctrl+Y undo / redo, Delete removes, Esc stops drawing, `+` `−` `0` zoom. Dragging with the right or middle mouse button, or with Space held, pans with any tool.

On a phone, every tool shows in two rows, the plan fills the screen and fits what is drawn, and what is selected opens in a sheet over the foot of the plan (tap its grip for all of it). The floor's settings, background, tools, export and print are under **More…**.

![Tools menu](../assets/screenshots/floor-plan-tools.webp)

### Items

`outlet`, `switch`, `fixture`, `fan`, `appliance`, `device`, `hvac`, `ev-charger`, `junction`, `panel`, `meter`, `pole`, `transformer`, `solar`, `battery`, `inverter`, `generator`, `jack`, `patch-panel`, `network-switch`.

- **At real size**: washer, dryer, fridge, freezer, range, dishwasher, water heater, furnace, condenser, rack, hot tub.
- Wall items (outlets, switches, network jacks) snap to the nearest wall and face the room.
- **GFCI outlet**: everything wired from its load side is protected.
- **Switch**: **Gangs** sets how many. Each gang lists what it switches (**Add**, or **Pick on plan** and tap the items), or **Controls nothing**. Selecting a switch, or something it switches, highlights the wires between them, through junction boxes and travelers. Where no wires join them, a dotted link is drawn.
- **3-way / 4-way**: set per gang. Gangs of these that switch the same light flip it together.
- **Simulate**: **On** / **Off** on each gang lights or darkens what it switches. **Reset simulation** clears it.
- **Circuit** or **Metered by**: the breaker feeding it, or, when its circuit is not known, the node measuring it. A meter it already had is placed beneath its circuit in the energy flow.
- **Trace its circuit**: switch a load on the item on and off; the matching channel is offered.

### Wires

| Kind | |
| --- | --- |
| `circuit` | Breaker to what it feeds |
| `feeder` | Panel to subpanel |
| `service` | Pole or transformer to meter and main panel |
| `network` | Patch panel or switch to a wall jack |

- **Supply side gang / Load side gang**: a wire to a multi-gang switch can be tied to one gang. Blank is the whole switch.
- **Carries**: power to the load (arrow), switch loop (dashed, no arrow) or travelers (double line, no arrow). A wire drawn from switch to switch is travelers.
- **Disconnected**: drawn faded and capped at both ends. A gang whose wires are all disconnected is dead.

Wiring an item with no circuit to one on a known circuit puts it on that circuit. A wire between network items is always a `network` cable.

### Network

Place **Network jack**, **Patch panel** and **Network switch** from the Item tool's Network group.

- A jack's **Patch panel port** is where its cable is punched down, or a switch port when it runs straight to the switch. One jack to a port.
- A jack on a patch panel picks its **Switch port**: the patch cord, kept on the patch panel (`Patches`).
- Cabling a jack on no port to a patch panel or switch puts it on the first free port.
- Every jack is labelled on the plan: its own `Label`, else its port, `PP1-07`. A jack on no port is marked `?`.
- A patch panel or switch lists its ports with the jack on each. Selecting one brings its jacks and cables forward.
- **Port schedule…** (or **Export… › Network port schedule**): a PDF of every patch panel and switch, port by port, with the jack, room, floor and switch port. Free ports are printed blank; jacks on no port are listed last.

### Rooms and walls

- Shared corners move together. Alt pulls a shared corner apart. Double-click a wall's middle dot to add a corner.
- Rooms, areas and single walls can be locked.
- Surfaces: wood, tile, carpet, concrete, stone, grass, gravel, dirt, deck, pavers, water, snow, stairs. `SurfaceColor` recolours.

### Units

`Gui.DistanceUnits`: `auto`, `imperial`, `metric`. Lengths accept `12' 6"`, `12ft 6in`, `150"`, `3.75 m`, `375 cm`. `Scale` is drawing units per metre (default 100).

## Other controls

| Control | |
| --- | --- |
| + Floor | Add a floor |
| Floor settings | Name, level, plot size, ground, **Arrange** |
| Background | Upload a plan image (PNG, JPEG, WebP, SVG) |
| Tools… › Rooms from tags | Turn room-like tags into rooms and areas, with a preview |
| Tools… › Publish rooms to Home Assistant | See [Locations](locations.md#home-assistant) |
| Export… | SVG, PNG, all floors as JSON, or the network port schedule as PDF. **Import floor plans…** reads it back. |
| Print | Print the floor |

## Where a node is

In order: its `Location`; an `AutoLocations` rule for its exact id; a placement metering it; a wildcard `AutoLocations` rule; the rooms its circuit serves; its feeder's location.

## Home Assistant

- Devices carry their room as `suggested_area` in discovery.
- With MQTT export on, every room, area, floor and site is published as a tier with power, energy and energy today.

## Plan storage

Plan images are stored outside the configuration, referenced by id. Max size `PlanStorage.MaxMegabytes` (10).

| Deployment | Setting |
| --- | --- |
| Helm | `floorPlans.persistence.enabled: true` (or `existingClaim`) |
| Docker | Mount a volume; set `PlanStorage.Directory` or `RPDU2MQTT_PLANS_DIRECTORY` |
| S3 bucket | `PlanStorage.ObjectStore`; secret in `RPDU2MQTT_PLANS_SECRET_KEY` |
| Cache on, nothing else set | Stored in Valkey |

A banner shows when no persistent storage is configured.

## YAML

```yaml
Gui:
  DistanceUnits: imperial
Plugins:
  locations:
    Sites:
      - Id: home
        Name: Home
        Floors:
          - Id: ground
            Name: Ground floor
            Level: 0
            Width: 1000
            Height: 700
            Scale: 100
            Ground: grass
            Rooms:
              - { Id: garage, Name: Garage, Surface: concrete, Shape: [ {X: 40, Y: 40}, {X: 380, Y: 40}, {X: 380, Y: 360}, {X: 40, Y: 360} ] }
              - { Id: patio, Name: Patio, Outdoor: true, Surface: pavers, Shape: [ {X: 680, Y: 300}, {X: 940, Y: 300}, {X: 940, Y: 560}, {X: 680, Y: 560} ] }
            Openings:
              - { Id: o_front, Kind: door, X: 470, Y: 560, Angle: 0, Width: 90 }
              - { Id: o_gdoor, Kind: garage-door, X: 190, Y: 40, Angle: 0, Width: 220 }
    Placements:
      - { Id: p_panel, Kind: panel, Label: Main Panel, Room: garage, Floor: ground, X: 48, Y: 200, Facing: 0, Panel: main }
      - { Id: p_fridge, Kind: appliance, Label: Fridge, Room: kitchen, Floor: ground, X: 430, Y: 82, Width: 85, Depth: 75, Footprint: fridge, Circuit: main/12, Node: fridge }
      - { Id: p_ko1, Kind: outlet, Label: Counter left, Room: kitchen, Floor: ground, X: 388, Y: 180, Facing: 0, Gfci: true, Circuit: main/2 }
      - { Id: p_light1, Kind: fixture, Room: garage, Floor: ground, X: 200, Y: 200 }
      - { Id: p_sw1, Kind: switch, Room: garage, Floor: ground, X: 300, Y: 44, Facing: 90, Gangs: [ { Label: Lights, Controls: [ p_light1 ], Way: 3 }, { Dead: true } ] }
      - { Id: patch_panel_1, Kind: patch-panel, Room: garage, Floor: ground, X: 60, Y: 300, Ports: 24, Patches: [ { Port: 7, Switch: network_switch_1/7 } ] }
      - { Id: network_switch_1, Kind: network-switch, Label: Core, Room: garage, Floor: ground, X: 60, Y: 330, Ports: 24 }
      - { Id: jack_1, Kind: jack, Room: kitchen, Floor: ground, X: 388, Y: 240, Facing: 0, Port: patch_panel_1/7 }
    Runs:
      - { Id: r_fridge, Kind: circuit, Floor: ground, Circuit: main/12, From: p_panel, To: p_fridge, Points: [ {X: 76, Y: 180}, {X: 430, Y: 180} ] }
      - { Id: r_jack1, Kind: network, Floor: ground, From: patch_panel_1, To: jack_1, Points: [ {X: 388, Y: 300} ] }
    AutoLocations:
      - { Match: "outlet:rack_pdu_1:*", Location: garage }
PlanStorage:
  Directory: /data/plans
  MaxMegabytes: 10
```

`Circuit` is `<panel id>/<breaker number>`. A jack's `Port` and a patch cord's `Switch` are `<patch panel or switch id>/<port>`. Ids are unique across sites, floors, rooms and areas.

Node, panel and breaker places (`Ext.locations`, under **Plugin settings**):

```yaml
EnergyFlow:
  Nodes:
    - { Id: fridge, Ext: { locations: { Location: kitchen } } }
  Panels:
    - Id: main
      Ext: { locations: { Location: garage } }
      Breakers:
        - { Number: "12", Ext: { locations: { Rooms: [kitchen] } } }
```

Older layouts migrate on load.
