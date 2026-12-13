import { markers, scripts } from '@/packages/tool-runtime/project-observation';

// Same literal for PowerShell and POSIX sh. No user interpolations, shell expansion or package execution.
export const PROJECT_OBSERVATION_COMMAND = `node -e "const fs=require('node:fs'),m=${JSON.stringify(markers).replaceAll('"', "'")}.filter(p=>fs.existsSync(p)),p='package.json';let scripts=[];try{const s=fs.lstatSync(p);if(s.isFile()&&s.size<=262144){const a=JSON.parse(fs.readFileSync(p,'utf8')).scripts;scripts=${JSON.stringify(scripts).replaceAll('"', "'")}.filter(k=>typeof a?.[k]==='string')}}catch{}console.log(JSON.stringify({markers:m,scripts}))"`;
