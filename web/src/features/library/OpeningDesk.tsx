import type { RefObject } from 'react';
import { ArrowUp, Plus, Sparkle } from '@phosphor-icons/react';
import { BRAND_EN } from '../../../../shared/brand.ts';
import type { Kind } from '../../../../shared/desktop.ts';
import { BrandMark } from '../../components/BrandMark.tsx';
import { kinds } from '../../director/model.ts';
import { icons } from './CreateDialog.tsx';
import styles from './Library.module.css';

const entries = ['idea', 'music', 'narration', 'article', 'linked'] as const;

export function OpeningDesk({ idea, setIdea, input, create }: {
  idea: string; setIdea: (text: string) => void; input: RefObject<HTMLInputElement | null>;
  create: (kind: Kind) => void;
}) {
  return (
    <>
      <div className={styles.heading}>
        <div className={styles.emblem}><BrandMark variant="app" size={44} /></div>
        <h1>你想在 <span>{BRAND_EN}</span> 中创作什么？</h1>
      </div>
      <div className={styles.deskCard}>
        <div className={styles.starts} role="group" aria-label="创作起点">
          {entries.map(kind => {
            const Icon = kind === 'idea' ? Sparkle : icons[kind][0];
            return (
              <button key={kind} aria-pressed={kind === 'idea'}
                onClick={() => kind === 'idea' ? input.current?.focus() : create(kind)}>
                <Icon size={14} />{kind === 'linked' ? '导入工程或视频' : kinds[kind]}
              </button>
            );
          })}
        </div>
        <form className={styles.composer} onSubmit={e => { e.preventDefault(); create('idea'); }}>
          <input type="text" ref={input} aria-label="创作灵感" value={idea} onChange={e => setIdea(e.target.value)}
            placeholder="随心输入你的画面构想，例如：末班车开走以后，站台上只剩一只等人的小狗…" />
          <div className={styles.composerFoot}>
            <button className={styles.moreCreate} type="button" aria-label="打开新建作品弹窗"
              title="打开完整新建作品弹窗" onClick={() => create('idea')}>
              <Plus size={14} /><span>更多设置</span>
            </button>
            <kbd className={styles.enterHint}>Enter</kbd>
            <button className={styles.send} type="submit" aria-label="新建作品" title="新建作品">
              <ArrowUp size={16} weight="bold" />
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
