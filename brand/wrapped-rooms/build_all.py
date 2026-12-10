"""Rend les salles en qualité finale, une à la fois, puis les prépare pour le site.

    python -I brand/wrapped-rooms/build_all.py [--rooms cinema garage …] [--height 2000] [--samples 256]
        [--work <dossier des rendus>]

Chaque salle passe par run.py (Blender sans fenêtre, `BLENDER` ou le chemin
par défaut de Blender 5.3), puis par encode.py, qui écrit le panorama et ses
cadres dans src/assets/wrapped/rooms/. Les rendus restent dans --work. Une
salle à la fois : elles se partagent la même carte graphique.
"""
import argparse
import os
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
BLENDER = os.environ.get('BLENDER', r'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe')


def rooms():
    folder = os.path.join(HERE, 'rooms')
    return sorted(name[:-3] for name in os.listdir(folder) if name.endswith('.py') and not name.startswith('_'))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--rooms', nargs='+', default=rooms())
    parser.add_argument('--height', type=int, default=2000)
    parser.add_argument('--samples', type=int, default=256)
    parser.add_argument('--work', default=os.path.join(tempfile.gettempdir(), 'wrapped-rooms'))
    args = parser.parse_args()

    for room in args.rooms:
        started = time.time()
        subprocess.run([BLENDER, '-b', '--factory-startup', '--python', os.path.join(HERE, 'run.py'), '--',
                        '--room', room, '--out', args.work, '--height', str(args.height), '--samples', str(args.samples)],
                       stdin=subprocess.DEVNULL, check=True, timeout=1800)
        subprocess.run([sys.executable, '-I', os.path.join(HERE, 'encode.py'), args.work, room],
                       stdin=subprocess.DEVNULL, check=True, timeout=300)
        print(f'BUILT {room} in {time.time() - started:.0f}s', flush=True)


main()
