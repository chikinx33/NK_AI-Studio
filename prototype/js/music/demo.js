// 예시 곡(직접 지은 멜로디와 가사). 반주는 자동 연주 규칙으로 깐다.
;(function (root) {
  const C = root.NK.music.core;
  // "높이/길이글자". 글자 뒤 _ 는 띄어쓰기, r 은 쉼표
  function melody(bars) {
    const out = [];
    bars.forEach((bar, i) => {
      let t = i * 16;
      bar.split(' ').forEach((x) => {
        const m = /^(r|\d+)\/(\d+)(.*)$/.exec(x);
        if (m[1] !== 'r') out.push(Object.assign({ p: +m[1], s: t, d: +m[2], v: 0.8, l: m[3].replace('_', '') }, m[3].includes('_') ? { sp: true } : {}));
        t += +m[2];
      });
    });
    return out;
  }
  const CHO = ['71/2퇴 71/2근 73/2하 71/2고_ 76/8만', '75/8나 r/8', '68/2지 68/2하_ 71/2합 73/2주 73/4실 71/4에', '69/8서 r/8', '71/2하 71/2루 73/2의_ 76/2소 78/8음', '75/8을 r/8', '73/2노 73/2래 76/4로_ 73/4바 71/4꾸', '71/12자 r/4'];
  const VER = ['64/2여 64/2섯_ 66/2시_ 68/2반_ r/8', '68/2불_ 66/2꺼 64/4진 r/8', '64/2사 64/2무 66/2실_ 68/2계 66/4단 64/4을_', '61/2뛰 64/2어 66/4서 r/8', '64/2기 64/2타 66/2를_ 68/2메 71/8고_', '68/4가 66/4는 r/8', '64/2네_ 66/2박 68/2자_ 71/2걸 68/4음 66/4에_', '66/4맞 64/8춰 r/4'];
  const cho = ['E', 'B', 'C#m', 'A', 'E', 'B', 'A', 'B'], ver = ['C#m', 'A', 'E', 'B', 'C#m', 'A', 'E', 'B'];

  root.NK.music.demo = function (names) {
    const song = C.newSong({ title: '퇴근하고 만나', bpm: 128, key: { pc: 4, m: false }, meter: '4/4', names });
    song.chords = [].concat(cho.slice(0, 4), ver, cho, ver, cho, cho.slice(0, 4));
    const id = {};
    song.tracks.forEach((t) => { id[t.type] = t.id; });
    const put = (t, b, n, notes) => song.regs.push(C.newReg(id[t], b, n, notes));
    const auto = (t, b, n, lv, seed) => put(t, b, n, C.generate(song, t, b, n, lv, seed));
    put('vocal', 4, 8, melody(VER));
    put('vocal', 12, 8, melody(CHO));
    put('vocal', 20, 8, melody(VER));
    put('vocal', 28, 8, melody(CHO));
    [[0, 4, 2], [4, 8, 0], [12, 8, 2], [20, 8, 1], [28, 8, 2], [36, 4, 2]].forEach(([b, n, lv]) => {
      auto('guitar', b, n, lv, 3);
      auto('drums', b, n, lv || 1, 5);
      if (b) auto('bass', b, n, lv, 2);
    });
    [[4, 8, 0], [12, 8, 1], [28, 8, 2]].forEach(([b, n, lv]) => auto('keys', b, n, lv, 4));
    return song;
  };
})(typeof window !== 'undefined' ? window : globalThis);
