<h1 align="center">herdr-mods</h1>

<p align="center">
  <b>Mods for <a href="https://herdr.dev">Herdr</a>, the desktop window for terminals and coding agents.</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/herdr--app-mods-blue" alt="Herdr mods">
  <img src="https://img.shields.io/badge/license-MIT-lightgrey" alt="MIT">
</p>

## Mods

| Mod                                          | Description                                                                                                    | Platform       |
| :------------------------------------------- | :------------------------------------------------------------------------------------------------------------- | :------------: |
| [**Prompt&nbsp;Composer**](prompt-composer/) | Compose prompts for coding agents: built-in macOS dictation, screenshots, prompt rewrite, send to any terminal | macOS&nbsp;26+ |

<p align="center">
  <a href="prompt-composer/"><img src="prompt-composer/preview.png" alt="Prompt Composer" width="640"></a>
</p>

---

## Install

Paste into your Herdr agent, replacing `<folder>` with the mod's folder:

```text
Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/yustrek/herdr-mods/tree/main/<folder>
```

The agent reads the mod's `RECIPE.md` and files, tells you what it touches,
then copies `mods/<name>/` into `~/.config/herdr-app/mods/`. Mods install
independently.

---

## Repository layout

```text
herdr-mods/
├── <folder>/
│   ├── mods/<name>/    # the mod, copied as-is into ~/.config/herdr-app/mods/
│   ├── README.md       # usage
│   ├── RECIPE.md       # rebuild brief for agents (herdr.dev format)
│   └── preview.png
└── LICENSE
```

## License

[MIT](LICENSE)
