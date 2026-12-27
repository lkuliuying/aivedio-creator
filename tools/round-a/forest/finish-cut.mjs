// Splice only the edited closed GOPs into the selected take, then check the decoded result.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';

const dir=resolve(import.meta.dirname,'../../../tmp/round-a/forest');
const project=resolve(import.meta.dirname,'../../../local/works/forest');
const take=process.argv[2];
const cuts={
  pause: {parent:'a', early:208, late:304, watch:'forest-A-refined.mp4'},
  stride:{parent:'r2',early:304, late:374, watch:'forest-R2-stride.mp4'},
};
if (!Object.hasOwn(cuts,take)) throw Error('Specify pause or stride');
const {parent,early,late,watch}=cuts[take];
const work=join(dir,take+'-cut');
mkdirSync(work,{recursive:true});
mkdirSync(join(dir,'../watch'),{recursive:true});
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const run=(tool,args)=>execFileSync(tool,['-v','error',...args],{cwd:work,windowsHide:true,encoding:'utf8'});
const selected=read(join(project,'studio/rehearsal.json')).takes.find(t=>t.id===parent);
const before=join(project,selected.path);
const snapshot=join(project,'snapshots',parent);
const expected=parent==='a' ? read(join(snapshot,'capture.json')).sha256 : read(join(snapshot,'edit.json')).result;
const edit=join(dir,'media',take+'.mp4');
const output=join(dir,'media',take+'-cut.mp4');
if(sha(before)!==selected.sha256 || selected.sha256!==expected ||
    sha(edit)!==read(join(dir,'work',take,'capture.json')).sha256) throw Error('Mismatched takes');
for (const [id,source] of [['original',before],['edited',edit]]) {
  run('ffmpeg',['-nostdin','-y','-i',source,'-c:v','copy','-f','segment','-segment_frames',early+','+late,
    '-reset_timestamps','1',id+'%d.mp4']);
}
writeFileSync(join(work,'cut.txt'),[
  'file original0.mp4','duration '+(early/30).toFixed(6),
  'file edited1.mp4','duration '+((late-early)/30).toFixed(6),'file original2.mp4',
].join('\n')+'\n');
run('ffmpeg',['-nostdin','-y','-f','concat','-i','cut.txt','-c:v','copy','-movflags','+faststart',output]);
const frames=file=>run('ffmpeg',['-nostdin','-i',file,'-an','-fps_mode','passthrough','-f','framemd5','-'])
  .trim().split(/\r?\n/).filter(s=>!s.startsWith('#')).map(s=>s.split(',').at(-1).trim());
const src=frames(before), revised=frames(edit), actual=frames(output);
const pts=JSON.parse(run('ffprobe',['-show_entries','frame=best_effort_timestamp_time','-of','json',output])).frames;
if (actual.length!==420 || pts.length!==420 || actual.some((digest,i)=>
  digest!==(i>=early&&i<late ? revised[i] : src[i]) || Math.abs(+pts[i].best_effort_timestamp_time-i/30)>.000001))
  throw Error('The edit must decode exactly to the selected frames and times');
const report={before:selected.sha256, edit:sha(edit), result:sha(output), from:early, until:late,
  originalDecodedFrames:actual.length-(late-early), revisedDecodedFrames:late-early, verifiedPTS:pts.length};
writeFileSync(join(work,'verified.json'),JSON.stringify(report,null,2));
console.log(report);
run('ffmpeg',['-nostdin','-y','-i',output,'-i',join(project,'media/original.wav'),'-map','0:v','-map','1:a',
  '-c:v','copy','-c:a','aac','-b:a','256k','-movflags','+faststart',join(dir,'../watch',watch)]);
