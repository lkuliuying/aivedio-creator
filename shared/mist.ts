import type { Mark, Shot } from './desktop.ts';

export const mistDefaults = {
  title: '雾海来信',
  brief: '风从海上来。她没有拆开信封，只是抬头等一盏灯。',
} as const;

// 选镜、示例工程、首版批注共用同一套时间和镜号。只在创建示例时写入副本。
export const mistShots: Shot[] = [
  {id:'1',title:'海雾',start:0,end:2,scale:'远景',description:'雾从礁石间散开，几只海鸥掠过浪尖。',
    composition:'海岸线从右上斜入，左侧留给落日。',camera:'固定远景，停留两秒。',sound:'海风渐起。'},
  {id:'2',title:'来信',start:2,end:4,scale:'特写',description:'她捏着信封一角，没有拆开。',
    composition:'火漆印落在画面中心。',camera:'切到手部特写。',sound:'风声延续。'},
  {id:'3',title:'侧影',start:4,end:6,scale:'近景',description:'风吹开她的头发。她抬眼望去。',
    composition:'顺着她的视线，在右侧留白。',camera:'切至侧脸近景。',sound:'保留风声。'},
  {id:'4',title:'灯塔',start:6,end:9,scale:'全景',description:'她望向对岸，灯光穿过海雾。',
    composition:'她在画面左侧，灯塔在右上方。',camera:'固定机位，光束从右向左扫过。',sound:'保留风声，让浪声渐渐退去。'},
];
export const mistNote = {
  time: 179 / 24,
  text: '她抬头时，让灯塔亮起来。\n就当是海给她的回信。',
  rect: { x: .782, y: .269, w: .0935, h: .125 },
} satisfies Pick<Mark, 'time' | 'text' | 'rect'>;

export function mistPosition(shotId?: string) {
  const shot = mistShots.find(item => item.id === shotId);
  return !shot || shot.start <= mistNote.time && mistNote.time < shot.end ? mistNote.time : shot.start;
}
