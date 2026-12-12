'use strict';
const fs = require('node:fs');
const path = require('node:path');

/** ที่เก็บฟิลเตอร์ของเกม: Documents\My Games\Path of Exile 2 */
function defaultFilterDir(documentsDir) {
  return path.join(documentsDir, 'My Games', 'Path of Exile 2');
}

/** เขียนไฟล์แบบเขียนลงไฟล์ชั่วคราวก่อนแล้วค่อยเปลี่ยนชื่อ กันเกมอ่านไฟล์ครึ่ง ๆ กลาง ๆ */
function writeFilterFile(dir, fileName, text) {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${fileName}.filter`);
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, target);
  return target;
}

module.exports = { defaultFilterDir, writeFilterFile };
