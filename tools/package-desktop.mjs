import { build, Platform, Arch } from 'electron-builder';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const runtime=process.env.VIDEOCUT_ELECTRON || require('electron');
const bin=process.env.VIDEOCUT_BIN || dirname(execFileSync('where.exe',['ffmpeg.exe'],{encoding:'utf8'}).split(/\r?\n/)[0]);
const resources=['ffmpeg.exe','ffprobe.exe'].map(name=>({from:join(bin,name),to:'bin/'+name}));
for(const name of ['LICENSE','README.txt']){
  const from=join(bin,'..',name);
  if(existsSync(from))resources.push({from,to:'bin/'+name});
}
const appConfig={
  appId:'com.videocut.studio',productName:'FrameCraft 帧匠',
  electronDist:dirname(resolve(runtime)),electronVersion:require('electron/package.json').version,
  artifactName:'FrameCraft-Setup-${version}-x64.exe',
  directories:{output:process.env.VIDEOCUT_PACKAGE_DIR || 'release'},asar:true,npmRebuild:false,compression:'normal',
  files:['desktop/dist/**','web/dist/**','package.json','LICENSE','!node_modules/**/*'],
  extraResources:[...resources,{from:'desktop/icon.png',to:'icon.png'},{from:'desktop/icon.ico',to:'icon.ico'},{from:'desktop/demo',to:'demo'}],
  win:{target:'nsis',executableName:'FrameCraft',icon:'desktop/icon.ico',signExecutable:false},
  nsis:{oneClick:false,perMachine:false,allowElevation:false,allowToChangeInstallationDirectory:true,
    createDesktopShortcut:true,createStartMenuShortcut:true,deleteAppDataOnUninstall:false,
    runAfterFinish:false,installerLanguages:['zh_CN','en_US']},
};
await build({targets:Platform.WINDOWS.createTarget(process.argv.includes('--dir')?'dir':'nsis',Arch.x64),
  publish:'never',config:appConfig});
