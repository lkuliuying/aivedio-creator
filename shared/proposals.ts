const command=/^(?:我)?(?:同意(?:这个方案|该方案|这版|并制作|制作|执行)?|确认(?:执行|制作|方案)?|批准(?:该方案|制作)?|(?:就)?(?:按照?|照)(?:这|那|当前|该)(?:一?版(?:方案)?|个方案|份方案|方案|个)(?:来(?:做)?|开始制作|制作|执行|开工|实施|做)|开始制作|直接制作|开始执行|开始吧|开工|执行吧|制作吧|去做吧)(?:吧|了)?$/;
const prefix=/^(?:好[的啊]?|可以|行|ok|没问题|同意|确认)[，,。！!]?/;

/** Only the director's entire message can authorize work. Never scan quoted text for keywords. */
export function approvalIntent(text:string):'approve'|'amend'|undefined {
  const normalized=text.trim().toLowerCase().replace(/\s+/gu,'').replace(/[。.!！]+$/u,'');
  if (!normalized || /[?？“”‘’"'「」『』]|不是|别做|先别|暂不|先不|不同意|取消|等等|暂停|再说|等我|先讨论|先看看|能否|可否|(?:不要|不用|别|不许)(?:开始|制作|开工|执行|做)|(?:吗|么|呢)$/.test(normalized)) return;
  for(const candidate of [normalized.replace(prefix,''),normalized]){
    if(command.test(candidate))return 'approve';
    const end=candidate.search(/[，,。！!；;]|但|不过|只是|另外|同时|记得/);
    if(end<1 || !command.test(candidate.slice(0,end)))continue;
    if(/改|调整|保留|换|加|移|灯|亮|秒|颜色|声音|镜头|减|删|去掉|提前|推迟|延后|缩短|延长|让|保持|降低|增强|把|结局|风格/.test(candidate.slice(end)))return 'amend';
  }
}
