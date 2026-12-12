// Puts BA Scout's icon, name and version on the portable exe (it starts out as Electron's)
const [exe, icon, version] = process.argv.slice(2)
let rcedit
try {
  rcedit = require('rcedit')
  rcedit = rcedit.rcedit || rcedit.default || rcedit
} catch {
  console.error('  rcedit is not installed (npm install adds it)')
  process.exit(1)
}
const v = /^\d+\.\d+\.\d+$/.test(version || '') ? version + '.0' : '1.0.0.0'
Promise.resolve(
  rcedit(exe, {
    icon,
    'file-version': v,
    'product-version': v,
    'version-string': {
      ProductName: 'BA Scout',
      FileDescription: 'BA Scout',
      InternalName: 'BA Scout',
      OriginalFilename: 'BA Scout.exe',
      CompanyName: 'BA Scout',
      LegalCopyright: ''
    }
  })
)
  .then(() => console.log('  Icon set.'))
  .catch((e) => {
    console.error('  ' + (e && e.message ? e.message : e))
    process.exit(1)
  })
