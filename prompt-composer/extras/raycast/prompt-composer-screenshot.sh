#!/bin/bash
# Raycast Script Command: a global hotkey screenshot for the Herdr Prompt Composer mod.
# Saves into ~/.cache/prompt-composer/shots/; Prompt Composer watches that folder and attaches
# new screenshots automatically.
#
# Setup: Raycast Settings > Script Commands > Add Script Directory (this folder),
#        then give "Screenshot to Prompt Composer" a hotkey (Root Search > Cmd-K >
#        Configure Command > Record Hotkey).
#
# @raycast.schemaVersion 1
# @raycast.title Screenshot to Prompt Composer
# @raycast.mode silent
# @raycast.packageName Herdr
# @raycast.icon 📷
# @raycast.description Drag a region (Space picks a window, Esc cancels); Prompt Composer attaches it

dir="$HOME/.cache/prompt-composer/shots"
mkdir -p "$dir"
f="$dir/$(date +%Y-%m-%d_%H%M%S).png"
screencapture -i -x "$f"
if [ -s "$f" ]; then echo "Added to Prompt Composer"; else echo "Screenshot cancelled"; fi
