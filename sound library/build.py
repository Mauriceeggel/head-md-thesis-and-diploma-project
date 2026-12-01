#!/usr/bin/env python3
"""
Library of digital sounds — génération de sounds.json

GitHub Pages est un site statique : la page ne peut pas lister elle-même
le contenu d'un dossier. Ce script parcourt sound/<dossier>/<fichier> et
écrit la liste des sons dans sounds.json, que l'app lit au démarrage.

Pour chaque son, il mesure aussi (avec ffmpeg) quelques caractéristiques
qui servent à placer les points sur la carte :
- duration   : durée en secondes
- brightness : centre de gravité du spectre en Hz (son sombre ↔ brillant)
- noisiness  : "flatness" du spectre, 0 = son tonal, 1 = bruit
- loudness   : niveau RMS en dB (son faible ↔ fort)
- peaks      : forme d'onde réduite (min/max sur 200 colonnes, de -100 à 100),
               pour dessiner le son sans avoir à le décoder (utile pour les
               musiques longues)

À relancer à chaque fois qu'un son ou un dossier est ajouté :
    python3 "sound library/build.py"

Les mesures déjà faites sont gardées (tant que le fichier n'a pas changé),
donc le script reste rapide même avec beaucoup de sons.
"""

import array
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SOUND_DIR = os.path.join(HERE, "sound")
OUT = os.path.join(HERE, "sounds.json")
EXTENSIONS = (".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus", ".webm")


def pretty_name(filename):
    """ "03_interface.mp3" → "interface", "bonfire-rest-ds1" → "bonfire rest ds1" """
    name = os.path.splitext(filename)[0]
    name = re.sub(r"^\d+[\s_.-]+", "", name)      # numéro de piste au début
    name = re.sub(r"[_-]+", " ", name).strip()
    return name or filename


def ffmpeg_lines(path, filters):
    """Lance ffmpeg avec un filtre audio et renvoie sa sortie texte."""
    result = subprocess.run(
        ["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-ac", "1",
         "-af", filters, "-f", "null", "-"],
        capture_output=True, text=True)
    return result.stdout + result.stderr


def waveform(path, columns=200):
    """Forme d'onde réduite : [min, max] par colonne, de -100 à 100."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", "4000", "-f", "s16le", "-"],
        capture_output=True).stdout
    samples = array.array("h")
    samples.frombytes(raw[: len(raw) // 2 * 2])
    if not samples:
        return []
    step = max(1, len(samples) // columns)
    out = []
    for i in range(0, min(len(samples), step * columns), step):
        chunk = samples[i:i + step]
        out.append([round(min(chunk) / 327.68), round(max(chunk) / 327.68)])
    return out


def analyse(path):
    out = ffmpeg_lines(
        path,
        "aspectralstats=measure=centroid+flatness,ametadata=print:file=-,"
        "astats=measure_overall=RMS_level+Peak_level:measure_perchannel=none")

    centroids = [float(v) for v in re.findall(r"aspectralstats\.1\.centroid=([\d.]+)", out)]
    flatness = [float(v) for v in re.findall(r"aspectralstats\.1\.flatness=([\d.]+)", out)]
    rms = re.search(r"RMS level dB: (-?[\d.]+|-inf)", out)
    peak = re.search(r"Peak level dB: (-?[\d.]+|-inf)", out)

    # Moyennes pondérées : on ignore les trames quasi vides (silence)
    pairs = [(c, f) for c, f in zip(centroids, flatness) if c > 0]
    brightness = sum(c for c, _ in pairs) / len(pairs) if pairs else 0
    noisiness = sum(f for _, f in pairs) / len(pairs) if pairs else 0

    duration = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "csv=p=0", path], capture_output=True, text=True).stdout.strip()

    def db(match):
        if not match or match.group(1) == "-inf":
            return -90.0
        return round(float(match.group(1)), 1)

    return {
        "duration": round(float(duration or 0), 2),
        "brightness": round(brightness),
        "noisiness": round(noisiness, 3),
        "loudness": db(rms),
        "peak": db(peak),
        "peaks": waveform(path),
    }


def main():
    if not os.path.isdir(SOUND_DIR):
        sys.exit("Dossier introuvable : " + SOUND_DIR)

    # Anciennes mesures, pour ne pas tout recalculer
    previous = {}
    if os.path.exists(OUT):
        try:
            for s in json.load(open(OUT, encoding="utf-8"))["sounds"]:
                previous[s["id"]] = s
        except (ValueError, KeyError):
            pass

    sounds = []
    folders = sorted(d for d in os.listdir(SOUND_DIR)
                     if os.path.isdir(os.path.join(SOUND_DIR, d)) and not d.startswith("."))

    for folder in folders:
        files = sorted(f for f in os.listdir(os.path.join(SOUND_DIR, folder))
                       if f.lower().endswith(EXTENSIONS) and not f.startswith("."))
        for f in files:
            path = os.path.join(SOUND_DIR, folder, f)
            sound_id = folder + "/" + f
            stat = os.stat(path)
            old = previous.get(sound_id)

            if old and old.get("bytes") == stat.st_size and "peaks" in old:
                data = old
            else:
                print("analyse :", sound_id)
                data = analyse(path)

            sounds.append({
                "id": sound_id,
                "name": pretty_name(f),
                "folder": folder,
                "file": "sound/" + folder + "/" + f,
                "bytes": stat.st_size,
                "duration": data["duration"],
                "brightness": data["brightness"],
                "noisiness": data["noisiness"],
                "loudness": data["loudness"],
                "peak": data["peak"],
                "peaks": data["peaks"],
            })

    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"folders": folders, "sounds": sounds}, fh, ensure_ascii=False, separators=(",", ":"))

    print(f"{len(sounds)} sons dans {len(folders)} dossier(s) → sounds.json")


if __name__ == "__main__":
    main()
