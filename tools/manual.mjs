// Copia docs/MANUAL.md dentro de la interfaz (ui/js/manual-text.js) para que el manual se vea sin conexión.
// Uso: node tools/manual.mjs   (después de editar docs/MANUAL.md)
import { readFileSync, writeFileSync } from 'node:fs';
const md = readFileSync(new URL('../docs/MANUAL.md', import.meta.url), 'utf8');
writeFileSync(new URL('../ui/js/manual-text.js', import.meta.url),
  `// Generado por tools/manual.mjs a partir de docs/MANUAL.md: no lo edites a mano.\nexport default ${JSON.stringify(md)};\n`);
console.log('ui/js/manual-text.js actualizado');
