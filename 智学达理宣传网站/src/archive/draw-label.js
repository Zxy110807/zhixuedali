drawLabel(index) {
    if (!this.labelTexture) return;
    const record = hd[index];
    const ctx = this.labelCanvas.getContext('2d');
    const ink = '#171713';
    const paper = '#fffaf0';
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, 1024, 440);
    ctx.fillStyle = ink;
    ctx.fillRect(12, 12, 1000, 6);
    ctx.fillRect(12, 419, 1000, 3);
    ctx.font = 'bold 64px MiSans';
    ctx.fillText('DALI ARCHIVE', 22, 89);
    ctx.fillRect(650, 30, 352, 64);
    ctx.fillStyle = paper;
    ctx.font = 'bold 35px MiSans';
    ctx.fillText(record.kind + ' / ' + record.department, 666, 76, 320);
    ctx.fillStyle = ink;
    const title = record.plainTitle;
    const width = 965;
    let size = 64;
    ctx.font = `bold ${size}px MiSans`;
    while (ctx.measureText(title).width > width && size > 34) {
        size -= 1;
        ctx.font = `bold ${size}px MiSans`;
    }
    let line = '';
    const lines = [];
    for (const character of title) {
        if (line && ctx.measureText(line + character).width > width) {
            lines.push(line);
            line = '';
        }
        line += character;
    }
    lines.push(line);
    if (lines.length > 2) {
        let last = Array.from(lines[1]);
        while (last.length && ctx.measureText(last.join('') + '…').width > width) last.pop();
        lines[1] = last.join('') + '…';
    }
    lines.slice(0, 2).forEach((text, i) => ctx.fillText(text, 24, 193 + i * (size + 3)));
    ctx.font = 'bold 130px MiSans';
    ctx.fillText('NO.' + record.id.slice(2), 22, 375);
    ctx.drawImage(this.labelMark, 790, 263, 210, 98);
    this.labelTexture.needsUpdate = true;
}
