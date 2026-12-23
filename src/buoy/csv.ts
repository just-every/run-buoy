/** One cell of a file for a spreadsheet. Text that a spreadsheet would run as a formula stays text. */
export function csvCell(value:unknown){
 const content=value==null?'':typeof value==='object'?JSON.stringify(value):String(value)
 const protect=typeof value==='string'&&/^[\t\r\n]|^\s*[=+@-]/u.test(content.normalize('NFKC'))
 return '"'+(protect?"'":'')+content.replaceAll('"','""')+'"'
}
export const csvText=(rows:unknown[][])=>rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n'
