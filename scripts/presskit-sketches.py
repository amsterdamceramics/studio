"""The AC27 press-kit layouts as Studio sketches. Each frame comes from Figma (page "Press kit", the *_overlay
frames) as an SVG with its fill off and the pattern taken out, laid over the board as the top layer; the Studio
draws the clay ground and the acid pattern underneath and moves the pattern. Re-export from Figma to update."""
import json, copy

CLAY, ACID = '#B4A48A', '#C7FF00'

def design(base, board, svg, amount=0.5):
    d = copy.deepcopy(base)
    d.update({'type': {'board': board, 'padding': 0.35}, 'background': CLAY, 'crop': 'full', 'motion': 'off', 'shapeMotion': 'off', 'shapeFill': ACID})
    d.pop('shapeOpacity', None)
    d['extras'] = [{'id': 1, 'fill': ACID, 'form': {'style': 'islands', 'size': amount, 'seed': 7, 'round': 0.6, 'spread': 1}}]
    d['overlay'] = {'src': f'overlays/{svg}', 'name': svg}
    # The type is all in the Figma layer; one empty text keeps the Studio's text list valid.
    d['layers'] = [{'id': 1, 'text': '', 'style': 'plain', 'fontSize': 40, 'align': 'left', 'lineHeight': 1.2, 'fill': '#000000', 'x': 64, 'y': 64}]
    return d

src = json.load(open('public/sketches.json'))
base = next(s for s in src['sketches'] if s['id'] == 'blobs-2')['design']
out = [
    {'id': 'presskit-poster', 'name': 'AC27 · Poster', 'design': design(base, 'iso', 'ac27-poster.svg')},
    {'id': 'presskit-web', 'name': 'AC27 · Web banner 16:9', 'design': design(base, 'r16x9', 'ac27-web.svg', 0.62)},
    {'id': 'presskit-square', 'name': 'AC27 · Square', 'design': design(base, 'square', 'ac27-square.svg')},
    {'id': 'presskit-story', 'name': 'AC27 · Story', 'design': design(base, 'story', 'ac27-story.svg')},
    {'id': 'presskit-instagram', 'name': 'AC27 · Instagram post 4:5', 'design': design(base, 'portrait', 'ac27-instagram.svg')},
]
json.dump({'app': src['app'], 'version': src['version'], 'sketches': out}, open('sketches/poster-2027-presskit.json', 'w'), ensure_ascii=False, indent=2)
src['sketches'] = [s for s in src['sketches'] if not s['id'].startswith('presskit-')] + out
json.dump(src, open('public/sketches.json', 'w'), ensure_ascii=False)
print('ok', len(src['sketches']))
