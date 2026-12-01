/**
 * Generates a memorable, high-entropy passphrase for passcode-protected notes.
 *
 * Four words are chosen independently and uniformly from a 256-word list using
 * `crypto.getRandomValues`. Because 256 is an exact byte range, every word is
 * picked with zero modulo bias, yielding 32 bits of entropy (~4.3 billion
 * combinations) in a short, easy-to-type form such as `amber-cedar-plume-fern`.
 */

export const PASSPHRASE_WORDS: readonly string[] = [
  'acorn', 'alder', 'amber', 'anise', 'apple', 'apron', 'arbor', 'arrow',
  'aspen', 'aster', 'atlas', 'attic', 'badge', 'baker', 'basil', 'beach',
  'beech', 'bench', 'berry', 'birch', 'blade', 'bloom', 'bluff', 'blush',
  'board', 'bough', 'bower', 'brass', 'bread', 'briar', 'brick', 'brook',
  'broom', 'brush', 'cabin', 'cairn', 'camel', 'canal', 'canoe', 'caper',
  'card', 'cargo', 'carol', 'cedar', 'cello', 'chalk', 'charm', 'chart',
  'chase', 'cheek', 'chess', 'chest', 'chime', 'china', 'chive', 'cider',
  'clamp', 'clasp', 'clear', 'cleft', 'cliff', 'cloak', 'clock', 'cloud',
  'clove', 'coach', 'coast', 'cocoa', 'comet', 'coral', 'couch', 'court',
  'craft', 'crane', 'crate', 'creek', 'crest', 'crisp', 'crown', 'crumb',
  'crust', 'cupid', 'curve', 'daisy', 'dance', 'delta', 'denim', 'depot',
  'diner', 'diver', 'dowel', 'draft', 'drape', 'dream', 'drift', 'drink',
  'dunes', 'dusk', 'eagle', 'earth', 'easel', 'ebony', 'eddy', 'egret',
  'elder', 'ember', 'enamel', 'fable', 'fawn', 'feast', 'fern', 'ferry',
  'fiber', 'field', 'finch', 'fjord', 'flame', 'flank', 'flare', 'flask',
  'flint', 'float', 'flock', 'flora', 'floss', 'flute', 'focus', 'folio',
  'forge', 'frame', 'frost', 'fruit', 'fudge', 'gable', 'gale', 'garde',
  'garnet', 'gecko', 'ginger', 'glade', 'glass', 'gleam', 'glide', 'glint',
  'globe', 'glory', 'gloss', 'glove', 'goose', 'gorge', 'grain', 'grape',
  'graph', 'grass', 'gravel', 'green', 'grove', 'gull', 'hazel', 'hearth',
  'heath', 'hedge', 'heron', 'hills', 'hinge', 'holly', 'honey', 'house',
  'husk', 'icing', 'index', 'inlet', 'ivory', 'jade', 'jamb', 'jaunt',
  'jello', 'jewel', 'jolly', 'joust', 'julep', 'juniper', 'kayak', 'kelp',
  'ketch', 'khaki', 'kiln', 'kite', 'knoll', 'koala', 'label', 'ladle',
  'larch', 'largo', 'latch', 'lathe', 'leaf', 'ledge', 'lemon', 'lemur',
  'lilac', 'linen', 'lizard', 'llama', 'locket', 'lodge', 'lofty', 'lotus',
  'lunar', 'lupin', 'lyre', 'macaw', 'magic', 'mango', 'manor', 'maple',
  'marsh', 'mason', 'match', 'mauve', 'meadow', 'melon', 'merry', 'mesa',
  'midge', 'mirth', 'misty', 'mocha', 'moose', 'morel', 'mossy', 'motel',
  'mound', 'mural', 'music', 'myrrh', 'nacre', 'nectar', 'nest', 'newt',
  'niche', 'noble', 'north', 'notch', 'novel', 'nylon', 'oaken', 'oasis',
  'ocean', 'ochre', 'olive', 'omega', 'onion', 'opal', 'opera', 'orbit',
];

export const PASSPHRASE_WORD_COUNT = 4;

/** Generates a 4-word hyphen-separated passphrase using the CSPRNG. */
export function generatePassphrase(wordCount: number = PASSPHRASE_WORD_COUNT): string {
  const bytes = new Uint8Array(wordCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => PASSPHRASE_WORDS[byte]).join('-');
}
