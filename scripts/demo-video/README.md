# Demo video

Records the sidebar → click → graph demo on a hidden Hyprland output, then zooms in on the sidebar.

```sh
hyprctl output create headless RSDEMO
hyprctl eval 'hl.monitor({ output = "RSDEMO", mode = "1920x1080@30", position = "-6000x-6000", scale = 1 })'
hyprctl eval 'hl.window_rule({ match = { class = "^rsdemo$" }, workspace = "3 silent" })'  # a workspace on RSDEMO
HOME=/home/lasu chromium-browser --class=rsdemo --user-data-dir="$(mktemp -d)" --remote-debugging-port=9333 \
  --no-first-run --disable-features=DisableLoadExtensionCommandLineSwitch \
  --disable-extensions-except="$PWD" --load-extension="$PWD" --lang=en-US --force-device-scale-factor=1.5 about:blank &
```

Reddit shows that fresh profile a reCAPTCHA. Move the window to your screen, solve it yourself, then move it back.

```sh
dunstctl set-paused true   # keep notifications out of the shot
uv run --no-project --with playwright python scripts/demo-video/record.py raw.mkv
dunstctl set-paused false
uv run --no-project --with numpy --with opencv-python-headless python scripts/demo-video/zoom.py raw.mkv raw.mkv.events.json dist/similar-subreddits-demo.mp4 </dev/null
hyprctl output remove RSDEMO
```
