// Usage: node scripts/check-merge-bot-parity.js /path/to/checkout/of/githubmergebot
// No production APIs, credentials or databases are used.
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const Engine = require('../services/mergeBot/engine');
const { defaults, issues } = require('../services/mergeBot/rules');
async function main() {
    const source = path.resolve(process.argv[2] || '');
    const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
    if (revision !== '49d45ee31e7e14a3feb935621d523a36fbacf163') throw new Error('Expected pinned upstream revision');
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-bot-oracle-'));
    const files = ['GitHubMergeBot.cs','IGitHubService.cs','IJiraService.cs','JiraIssuesParser.cs','AffectedAreaPullRequestParser.cs','JiraCommentBuilder.cs','FeaturePullBodyBuilder.cs','PullRequest.cs','PullRequestBuildState.cs','PullRequestBuildStatus.cs','Review.cs','User.cs','Commit.cs','MergeRequestRequest.cs','Enums/MergeRequestOrderBy.cs','Enums/MergeRequestSort.cs','Extensions/EnumerableExtensions.cs'];
    for (const file of files) fs.copyFileSync(path.join(source, 'GitHubMergeBot', file), path.join(temp, path.basename(file)));
    fs.copyFileSync(path.join(__dirname, 'merge-bot-oracle/Program.cs'), path.join(temp, 'Program.cs'));
    fs.writeFileSync(path.join(temp, 'Oracle.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework><EnableNETAnalyzers>false</EnableNETAnalyzers></PropertyGroup></Project>');
    const scenarios = [], options = ['Merge after build','Merge without review','Merge without checks','Not Merge','Autoresolve conflicts'];
    for (let mask = 0; mask < 32; mask++) for (const approved of [false,true]) for (const mergeable of [false,true]) for (const ignore of [false,true]) for (const required of [0,2]) for (const successes of [1,2]) for (const overall of ['success','failure','pending']) {
        scenarios.push({ labels: options.filter((_,i) => mask & (1 << i)), approved, mergeable, conflicts: !mergeable, ignore, required, successes, overall });
    }
    fs.writeFileSync(path.join(temp, 'input.json'), JSON.stringify(scenarios));
    const url = 'https://jira.parcsis.org/browse/CASEM-';
    const bodies = ['', `:ledger: ${url}1 ${url}2 :fire:`, `:ledger: ${url}1 :fire: :ledger: nothing :fire:`, `:ledger: :fire: ${url}3 :fire:`, `:ledger: ${url}1 :ledger: ${url}2 :fire:`, `:ledger: ${url}1\n${url}1\n:fire:`];
    fs.writeFileSync(path.join(temp, 'bodies.json'), JSON.stringify(bodies));
    execFileSync('dotnet', ['build', path.join(temp, 'Oracle.csproj'), '-o', path.join(temp, 'out'), '--nologo', '-v:q'], { stdio: 'pipe', timeout: 120000 });
    execFileSync('dotnet', [path.join(temp, 'out/Oracle.dll'), path.join(temp, 'input.json'), path.join(temp, 'output.json'), path.join(temp, 'bodies.json'), path.join(temp, 'parsed.json')], { stdio: 'pipe', timeout: 60000 });
    const parsed = JSON.parse(fs.readFileSync(path.join(temp, 'parsed.json')));
    bodies.forEach((body,i)=>{ if (JSON.stringify(issues(body,'CASEM'))!==JSON.stringify(parsed[i])) throw new Error(JSON.stringify({body,expected:parsed[i],actual:issues(body,'CASEM')})); });
    const expected = JSON.parse(fs.readFileSync(path.join(temp, 'output.json')));
    for (let i = 0; i < scenarios.length; i++) {
        const s = scenarios[i];
        const pull = { number:1, title:'Title', body:'', url:'https://example.com/mr/1', sha:'sha', head:'feature/a', base:'develop', labels:s.labels, mergeable:s.mergeable, hasConflicts:s.conflicts };
        const git = { reviews: async () => s.approved ? [{id:5,login:'ann',state:'active',commit:'sha'}] : [], commits: async () => [{sha:'sha',message:'Feature',date:'2026-10-10'}], build: async () => ({overall:s.overall,statuses:Object.fromEntries(Array.from({length:s.successes},(_,i)=>[String(i),'success']))}), merge:async()=>true };
        for (const name of ['addLabels','removeLabel','reviewers','approve','comment','deleteBranch']) git[name] = async () => {};
        const engine = new Engine({ git, jira:{}, teamcity:{queue:async()=>[],run:async()=>true}, mode:'active', rules:{...defaults,numberOfSuccessChecks:s.required,ignoreFailedChecks:s.ignore,reopenBuildParts:[],resolverBuildType:'Resolver'} });
        const result = await engine.process(pull,[pull]);
        const actual = result.actions.map(action=>action.name);
        if (JSON.stringify(actual)!==JSON.stringify(expected[i].filter(action => action !== 'resolve-conflicts'))) throw new Error(JSON.stringify({scenario:s,expected:expected[i],actual}));
    }
    console.log(`PASS: ${scenarios.length} scenarios match upstream C# action order except explicitly removed conflict resolution (${revision}).`);
}
main().catch(error => { console.error(error.stdout?.toString() || error.message); process.exitCode=1; });
