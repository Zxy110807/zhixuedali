import { useState, type ReactNode } from 'react';
import { sfx } from '../lib/sound';

type FolderProps = {
  title: string;
  hint: string;
  tone: 'weak' | 'normal' | 'strong';
  count: number;
  /** 合着的时候从里面露出来的几张纸：只写知识点名字，最多三张。 */
  peek?: string[];
  defaultOpen?: boolean;
  children: ReactNode;
};

/**
 * 文件夹：背板、标签、露出来的几张纸、前盖。
 * 点前盖或标签，前盖像吊桥一样放倒，里面的知识点铺在背板上；再点一下合上。
 * 合着的时候里面不可点。露出来的纸只是封面，不单独响应点击。
 */
export function Folder({ title, hint, tone, count, peek = [], defaultOpen = false, children }: FolderProps) {
  const [open, setOpen] = useState(defaultOpen);
  const toggle = () => { sfx.tap(); setOpen((o) => !o); };
  const word = open ? '收起' : '打开';

  return (
    <section className={`folder tone-${tone}`} data-open={open || undefined}>
      <div className="folder-back">
        <button type="button" className="folder-tab" aria-expanded={open} onClick={toggle}>
          <span className="folder-name">{title}</span>
        </button>

        <div className="folder-peek" aria-hidden="true" onClick={toggle}>
          {peek.slice(0, 3).map((t, i) => (
            <span key={i} className="folder-sheet"><b>{t}</b></span>
          ))}
        </div>

        <div className="folder-body" inert={!open}>
          <div className="folder-clip">
          <div className="folder-papers">
            <div className="folder-inside">
              <span className="folder-hint">{hint}</span>
              <button type="button" className="pill" onClick={toggle}>{word}</button>
            </div>
            {children}
          </div>
          </div>
        </div>

        <div className="folder-flap">
          <button type="button" className="folder-front" aria-expanded={open} aria-label={`${word}${title}文件夹`} onClick={toggle}>
            <span className="folder-face folder-face-out">
              <span className="folder-hint">{hint}</span>
              <span className="folder-foot">
                <span className="folder-count"><b className="num">{count}</b>个知识点</span>
                <span className="pill">{word}</span>
              </span>
            </span>
            <span className="folder-face folder-face-in" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
