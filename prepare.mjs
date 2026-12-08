import { prepareLab } from './laboratory.mjs';

if (process.argv.length !== 3) throw new Error('Usage: node prepare.mjs <new-private-lab-directory>');
process.stdout.write(`${prepareLab(process.argv[2])}\n`);
