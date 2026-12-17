import { startAllMapsJob, getAllMapsJob, saveAllMapsJob, cancelAllMapsJob, isJobActive } from '../route/batchJobs.js';

const args = process.argv.slice(2);
const options = {};
let outputDir, background = false, operation, id;
try {
    for (let index = 0; index < args.length; index++) {
        const arg = args[index];
        if (arg === '--background') background = true;
        else if (arg === '--no-save') options.save = false;
        else if (arg === '--count') options.requested = Number(args[++index]);
        else if (arg === '--stops') options.stopCount = Number(args[++index]);
        else if (arg === '--daiba-altitude') options.daibaAltitude = args[++index];
        else if (arg === '--out') { outputDir = args[++index]; if (!outputDir) throw new Error('--out requires a directory'); }
        else if (['--status', '--save', '--cancel'].includes(arg)) {
            if (operation) throw new Error('Specify one job operation');
            operation = arg; id = args[++index];
            if (!id) throw new Error(`${arg} requires a job ID`);
        } else if (arg === '--help') {
            console.log('npm run routes:all -- [--background] [--count 5] [--stops 4] [--out DIR] [--no-save] [--daiba-altitude high|original]\nJob operations: --status ID | --save ID | --cancel ID');
            process.exit(0);
        } else throw new Error(`Unknown argument: ${arg}`);
    }
    if (operation) {
        const action = { '--status': getAllMapsJob, '--save': saveAllMapsJob, '--cancel': cancelAllMapsJob }[operation];
        console.log(JSON.stringify(await action(id), null, 2));
    } else {
        let state = await startAllMapsJob(options, { outputDir });
        console.log(`Job: ${state.id}\nStatus: npm run routes:all -- --status ${state.id}`);
        if (!background) {
            let previous = '';
            while (isJobActive(state)) {
                await new Promise(resolve => setTimeout(resolve, 1000));
                state = await getAllMapsJob(state.id);
                const line = state.maps.map(map => `${map.stageId}: ${map.phase} ${map.completed}/${map.requested} (${map.generated} generated)`).join(' | ');
                if (line !== previous) { console.log(line); previous = line; }
            }
            console.log(JSON.stringify(state, null, 2));
            if (state.status !== 'completed' || state.saveError) process.exitCode = 1;
        }
    }
} catch (error) { console.error(error.message); process.exitCode = 1; }
