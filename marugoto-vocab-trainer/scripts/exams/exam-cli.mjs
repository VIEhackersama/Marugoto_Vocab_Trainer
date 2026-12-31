import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildExamScope } from './lib/examScope.mjs';
import { lintExamDocument } from './lib/examLinter.mjs';

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) flags[key] = true;
      else {
        flags[key] = next;
        i++;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

async function readJsonFile(filePath) {
  const raw = (await readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
  return JSON.parse(raw);
}

function formatStats(stats) {
  const lines = [
    `Schema: v${stats.schemaVersion} | Câu: ${stats.questionCount} (MC:${stats.singleChoiceCount}, Fill:${stats.fillBlankCount}, Essay:${stats.essayCount}) | Media: ${stats.mediaCount}`,
  ];
  if (Object.keys(stats.mediaKinds).length) {
    lines.push(`Media kinds: ${Object.entries(stats.mediaKinds).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  if (Object.keys(stats.mondaiCounts).length) {
    lines.push(`Mondai: ${Object.entries(stats.mondaiCounts).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  if (Object.keys(stats.difficultyCounts).length) {
    lines.push(`Difficulty: ${Object.entries(stats.difficultyCounts).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  const distTotal = stats.answerDistribution.reduce((a, b) => a + b, 0);
  if (distTotal > 0) {
    lines.push(`Key balance (4-opt): A:${stats.answerDistribution[0]} B:${stats.answerDistribution[1]} C:${stats.answerDistribution[2]} D:${stats.answerDistribution[3]}`);
  }
  lines.push(`Linked Bunpro targets: ${stats.targetCount}`);
  return lines.join('\n');
}

const rootDir = process.cwd();
const [command, ...rest] = process.argv.slice(2);
const { positionals, flags } = parseArgs(rest);

try {
  if (command === 'scope') {
    const scope = await buildExamScope({
      level: flags.level || 'N5',
      mode: flags.mode || 'full',
      lessonsSpec: flags.lessons || '',
      dbPath: flags.db || null,
      rootDir,
    });
    const out = flags.out ? path.resolve(flags.out) : path.join(rootDir, 'tmp', `exam-scope-${scope.level.toLowerCase()}-${scope.mode}.json`);
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, JSON.stringify(scope, null, 2) + '\n', 'utf8');
    console.log(`Đã xuất Scope Pack: ${out}`);
    console.log(JSON.stringify({ dbSource: scope.dbSource, ...scope.summary }, null, 2));
  } else if (command === 'lint' || command === 'publish') {
    const examFile = positionals[0];
    if (!examFile) throw new Error(`Cần truyền đường dẫn file đề JSON. Ví dụ: npm run exams:${command} -- path/to/exam.json`);
    const doc = await readJsonFile(path.resolve(examFile));
    const scope = flags.scope ? await readJsonFile(path.resolve(flags.scope)) : null;
    const report = lintExamDocument(doc, { scope, rootDir, enforceQuality: !flags['no-quality'] });

    console.log(formatStats(report.stats));
    if (report.warnings.length) {
      console.warn(`\nCảnh báo (${report.warnings.length}):`);
      report.warnings.forEach(w => console.warn(`  - ${w}`));
    }
    if (!report.valid) {
      console.error(`\nLỗi (${report.errors.length}):`);
      report.errors.forEach(e => console.error(`  - ${e}`));
      process.exit(1);
    }

    if (command === 'publish') {
      const libDir = path.join(rootDir, 'public', 'exams', 'library');
      const dataExamsDir = path.join(rootDir, 'backend', 'data', 'exams');
      const filename = `${doc.id}.json`;
      await mkdir(libDir, { recursive: true });
      await mkdir(dataExamsDir, { recursive: true });
      const libTarget = path.join(libDir, filename);
      const dataTarget = path.join(dataExamsDir, filename);
      const formatted = JSON.stringify(doc, null, 2) + '\n';
      await writeFile(libTarget, formatted, 'utf8');
      await copyFile(libTarget, dataTarget);
      console.log(`\nPublish thành công (0 lỗi, ${report.warnings.length} cảnh báo):`);
      console.log(`  - Library: ${libTarget}`);
      console.log(`  - Backend auto-sync: ${dataTarget}`);
    } else {
      console.log(`\nLint đạt (0 lỗi, ${report.warnings.length} cảnh báo).`);
    }
  } else {
    console.log(`Usage:
  node scripts/exams/exam-cli.mjs scope --level N5|N4 --mode learned|lessons|full [--lessons 1-5] [--db path] [--out path]
  node scripts/exams/exam-cli.mjs lint <exam.json> [--scope scope.json] [--no-quality]
  node scripts/exams/exam-cli.mjs publish <exam.json> [--scope scope.json] [--no-quality]`);
    process.exit(command ? 1 : 0);
  }
} catch (error) {
  console.error(`Lỗi: ${error.message}`);
  process.exit(1);
}
