import { mkdirSync, copyFileSync } from 'node:fs';
mkdirSync('dist',{recursive:true});
for (const file of ['index.html','pilot.js','teacher.html']) copyFileSync(file,'dist/'+file);
