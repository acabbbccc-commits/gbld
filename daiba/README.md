# DAIBA stage package

DAIBA is intentionally isolated from the normal city-stage development path.
Keep DAIBA-only assets, routes, scripts, and runtime behavior in this folder.
The game discovers `stageData.js` as an optional stage package and imports
`patch.js` only after DAIBA is selected on the start screen.

The normal game code is developed and tested against SHIBUYA and SHINJUKU.
Changes to city-stage code must not require DAIBA-specific behavior.

