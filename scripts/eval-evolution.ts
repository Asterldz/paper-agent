import { formatEvolutionEvalMarkdown, runEvolutionEvaluationSuite } from '../services/agent/evolutionEval';

async function main() {
  const markdown = process.argv.includes('--markdown');
  const summary = await runEvolutionEvaluationSuite();
  console.log(markdown ? formatEvolutionEvalMarkdown(summary) : JSON.stringify(summary, null, 2));
  if (summary.failed > 0) process.exitCode = 1;
}

void main();
