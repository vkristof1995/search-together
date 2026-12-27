// Draws the fictional demo portraits and the app icon PNG. Run once: node tools/demo/art.mjs
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const person = ({ bg, skin, hair, coat, cap, beard, glasses, bald, moustache }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500" width="800" height="1000">
<rect width="400" height="500" fill="${bg[0]}"/><path d="M0 330q90-70 190-30t210-50v250H0z" fill="${bg[1]}"/>
<path d="M40 500c0-110 60-150 160-150s160 40 160 150z" fill="${coat}"/><path d="M160 300h80v62c0 24-80 24-80 0z" fill="${skin[1]}"/>
${bald ? '' : `<path d="M108 215c-10-100 40-140 92-140s102 40 92 140c-4 40-20 60-20 60H128s-16-20-20-60z" fill="${hair}"/>`}
<ellipse cx="200" cy="222" rx="76" ry="96" fill="${skin[0]}"/>
${bald ? '' : `<path d="M122 205c10-66 50-84 90-80 44 4 62 40 66 80-30-10-50-34-62-50-20 26-60 44-94 50z" fill="${hair}"/>`}
${beard ? `<path d="M126 238c4 70 40 92 74 92s70-22 74-92c-14 26-40 30-74 30s-60-4-74-30z" fill="${hair}"/>` : ''}
${moustache ? `<path d="M160 266c14-14 32-12 40-6 8-6 26-8 40 6-14 8-30 8-40 2-10 6-26 6-40-2z" fill="${hair}"/>` : ''}
${cap ? `<path d="M116 178c0-80 40-112 84-112s84 32 84 112z" fill="${cap}"/><rect x="106" y="162" width="188" height="30" rx="15" fill="${cap}"/>` : ''}
<circle cx="170" cy="222" r="6" fill="#2a2320"/><circle cx="230" cy="222" r="6" fill="#2a2320"/>
<path d="M176 282q24 16 48 0" stroke="#8c4a3c" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M200 228l-7 26h12" stroke="${skin[1]}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
${glasses ? '<g fill="none" stroke="#3b3b3b" stroke-width="5"><circle cx="168" cy="222" r="24"/><circle cx="232" cy="222" r="24"/><path d="M192 220h16"/></g>' : ''}</svg>`;
const clue = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="1200" height="750"><rect width="800" height="500" fill="#6f7a48"/>${Array.from({ length: 160 }, (_, i) => `<path d="M${(i * 137) % 800} ${(i * 89) % 520}l${(i % 9) - 4} -${26 + (i % 22)}" stroke="${['#8a9a55', '#56613a', '#a08a4a'][i % 3]}" stroke-width="5" stroke-linecap="round"/>`).join('')}
<path d="M250 330c-10-130 70-190 160-180s140 80 130 180z" fill="#8f959a"/><rect x="232" y="310" width="326" height="56" rx="28" fill="#767c82"/>${Array.from({ length: 11 }, (_, i) => `<path d="M${256 + i * 28} 318v40" stroke="#5f656b" stroke-width="6"/>`).join('')}<circle cx="400" cy="146" r="28" fill="#a9afb4"/></svg>`;

const out = {
  '1.jpg': person({ bg: ['#c9dbe6', '#8fae8b'], skin: ['#f0cdb4', '#dcb092'], hair: '#d5d5d2', coat: '#7c2436', glasses: true }),
  '2.jpg': person({ bg: ['#f1dfc4', '#c99a5b'], skin: ['#e8bd9b', '#cf9c78'], hair: '#5a3b28', coat: '#2c5b9e', beard: true }),
  '3.jpg': person({ bg: ['#bfe0e2', '#5fa0ab'], skin: ['#edc4a6', '#d3a182'], hair: '#8d8378', coat: '#4c6a3c', bald: true, moustache: true }),
  'clue.jpg': clue,
};
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage();
for (const [name, svg] of Object.entries(out)) {
  await p.setContent(`<body style="margin:0">${svg}`);
  await p.locator('svg').first().screenshot({ path: path.join(import.meta.dirname, name), type: 'jpeg', quality: 82 });
}
const icon = readFileSync(path.join(import.meta.dirname, '../../public/icon.svg'), 'utf8').replace('<svg ', '<svg width="180" height="180" ');
await p.setContent(`<body style="margin:0">${icon}`);
await p.locator('svg').first().screenshot({ path: path.join(import.meta.dirname, '../../public/icon-180.png') });
await b.close();
