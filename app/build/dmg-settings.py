# dmgbuild settings for the openuse installer window.
# Usage: dmgbuild -s build/dmg-settings.py -D app="dist/mac-arm64/Open Use.app" "openuse" dist/Open-Use.dmg
import os

app = defines['app']  # noqa: F821
here = defines.get('build', 'build')  # noqa: F821

format = 'ULMO'
filesystem = 'HFS+'
files = [app]
symlinks = {'Applications': '/Applications'}
background = os.path.join(here, 'dmg', 'bg.png')  # bg@2x.png beside it is picked up for Retina
icon = os.path.join(here, 'icon.icns')

window_rect = ((200, 160), (640, 420))
default_view = 'icon-view'
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
icon_size = 128
text_size = 13
arrange_by = None
icon_locations = {
    os.path.basename(app): (170, 190),
    'Applications': (470, 190),
}
