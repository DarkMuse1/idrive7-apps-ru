# ETA Bar

Apple Maps' arrival time, time left and distance on the instrument cluster during a CarPlay route, and a music widget over the
right gauge. BMW shows an arrival time only for its own navigation.

iDrive 7 · package `aref_eta` · also inside [Car Hub](../../README.md#car-hub) · [all apps and how to install](../../README.md)

![The cluster with the arrival time at the bottom and the music widget on the right](../../docs/screenshots/aref_eta/cluster.png)

*An illustration, not a photo.*

**Needs** the *Cluster renderer* tool from the Store (Maps on cluster installs it too).

## The arrival time

It appears by itself when a route starts, changes the moment the phone sends new numbers (a reroute too), and leaves when the
route ends. If the phone stops sending the route, it hides rather than show old numbers.

- **On / Off** and **Preview** (30 seconds, no route needed).
- **Arrows, Bigger, Smaller, Reset:** place it. The place is saved.
- **Settings > Where:** the bottom strip (default), or an island at the top that drops out and shrinks back, like the iPhone's. [See it move](../../docs/screenshots/aref_eta/island.gif).
- **Looks:** black, smoked, outline or plain text. [All four](../../docs/screenshots/aref_eta/cluster-looks.png).
- **Time left** can turn orange or red. CarPlay doesn't send Apple Maps' delay, so the app guesses it from how the arrival time slips.

## The second slot

**Settings > Second slot** fills the right gauge: oil and gear, oil and coolant, g-force, a clock, or **music** (cover, title,
progress, and the blurred cover behind it). Size, edges, blur and strength are in Settings.

## When it steps aside

- **BMW's pop-ups and messages:** the arrival time leaves until they're gone.
- **Another app's cluster theme:** everything of ETA Bar's leaves, and comes back after it. It learns which driving modes bring a
  theme, and a short dark fade covers the switch (Settings > Fade when a cluster theme comes or goes).

## Full map (not working yet)

Pressing BC on the left stalk twice will spread the cluster's map to the gauges. It waits for a version of the Cluster renderer
that isn't released. Until then the press does nothing.

## Safety

It reads the car's route, song and driving data, and draws on the cluster through the Cluster renderer. It sends nothing to
any control unit.
