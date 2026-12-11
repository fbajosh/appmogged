function commonsPortrait(subject, file, directory, width, credit, license, terms) {
  const filename = encodeURIComponent(file);
  return {
    subject,
    thumbnail: `https://thumb.wikimedia.org/wikipedia/commons/thumb/${directory}/${filename}/${width}px-${filename}`,
    source: `https://commons.wikimedia.org/wiki/File:${filename}`,
    credit,
    license,
    terms,
  };
}

export const samplePortraits = [
  commonsPortrait("Queen + Adam Lambert", "Queen_+_Adam_Lambert_The_Rhapsody_Tour_(49997008308).jpg",
    "6/6b", 500, "Dick Thomas Johnson", "CC BY 2.0", "https://creativecommons.org/licenses/by/2.0/"),
  commonsPortrait("Björk", "Björk_performing_at_Cirque_en_Chantier_1_edit.jpg",
    "9/98", 500, "Rlef89", "CC BY-SA 2.0", "https://creativecommons.org/licenses/by-sa/2.0/"),
  commonsPortrait("Radiohead", "ACL_Radiohead_2016_(30123314982).jpg",
    "d/d4", 330, "ღ ℂℏ℟ḯʂ ღ", "CC BY 2.0", "https://creativecommons.org/licenses/by/2.0/"),
  commonsPortrait("Johnny Cash", "JohnnyCash1969.jpg",
    "f/f2", 500, "Joel Baldwin", "Public domain"),
];
