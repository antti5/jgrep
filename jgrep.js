#!/usr/bin/env node

import cmdLineArgs from '@antti5/cmd-line-args';
import fs from 'fs';
import zlib from 'zlib';

let printPath = false;
let printKey = false;
let printValue = false;
let quietMode = false;
let veryQuietMode = false;
let matchPath = true;
let matchValue = false;
let printJustOne = false;
let printUniqueOnly = false;
let printEnclosingObject = false;
let indentObjects = false;
let ignoreCase = false;
let lookupIdentifiers = false;

let patternPath = null;
let patternValue = null;

const pathStack = [];
let currentFile = null;
let uniqueValues = null;

let matchesFound = false;


/* Recursive function for traversing an object */

const traverse = o => {
   for (const [key, value] of Object.entries(o)) {
      pathStack.push(key);
      const path = pathStack.join('.');

      let match = false;
      if (matchPath && matchValue && !(value instanceof Object)) // TODO: Discard?
         match = path.match(patternPath) && String(value).match(patternValue);
      else if (matchPath)
         match = path.match(patternPath);
      else if (matchValue && !(value instanceof Object))
         match = String(value).match(patternValue);

      if (match) {

         /* In very quiet mode we can exit immediately */
         if (veryQuietMode)
            process.exit(0);

         matchesFound = true;

         let output = '';

         /* Print file name, if processing a file */
         if (currentFile)
            output += currentFile + (printPath || printKey || printValue ? ': ' : '');

         /* Print whole key path, or alternatively just the key. If any part of the path stack
         is a specified identifier, replace the identifier with the respective string in output. */
         if (printPath || printKey)
            output +=
               pathStack.slice(printPath ? 0 : -1).map(s => s in ids ? `<${ids[s]}>`.replaceAll(' ', '_') : s).join('.') +
               (printValue ? ' = ' : '');

         /* Print the value */
         if (printValue) {

            /* Use either the enclosing object or the property value */
            const printedValue = printEnclosingObject ? o : value;

            if (printedValue instanceof Object) {
               output += JSON.stringify(
                  printedValue,

                  /* If specified identifiers are specified, use a replacer function to replace
                  any object property names with the identifiers. */
                  Object.keys(ids).length > 0 ?
                     (k, v) => {
                        if (v instanceof Object)
                           for (const s of Object.keys(v))
                              if (s in ids) {
                                 v[`<${ids[s].replaceAll(' ', '_')}>`] = v[s];
                                 delete v[s];
                              }
                        return v;
                     } :
                     null,

                  indentObjects ? 3 : undefined
               );

               /* When printing an object value on multiple lines, add an empty line after it
               to make the output more readable. */
               if (indentObjects)
                  output += '\n';
            }

            else
               output += printedValue?.toString() ?? '(null)';
         }

         /* If printing only unique values, store the output and their counts */
         if (printUniqueOnly && printValue) {
            const stringified = JSON.stringify(value);
            if (stringified in uniqueValues)
               uniqueValues[stringified].count++;
            else
               uniqueValues[stringified] = {
                  output,
                  count: 1,
                  order: Object.values(uniqueValues).length
               };
         }
         /* Otherwise print the value straight away */
         else
            process.stdout.write(output + '\n');

         /* Return false if only one match is to be printed */
         if (printJustOne) {
            pathStack.pop();
            return false;
         }
      }

      /* Non-matching Object property: Make a recursive call. Return if return value is false.  */
      else if (value instanceof Object)
         if (!traverse(value)) {
            pathStack.pop();
            return false;
         }

      pathStack.pop();
   }

   return true;
};

/* Process arguments starting with a dash */
// let args = process.argv.slice(2);
// while (args[0] && args[0].length > 0 && args[0].charAt(0) === '-') {
//    for (const c of args[0].substring(1)) {
//       switch (c) {
//          case 'k':
//             printKey = true;
//             break;
//          case 'v':
//             printValue = true;
//             break;
//          case 'p':
//             printPath = true;
//             break;
//          case 'q':
//             quietMode = true;
//             break;
//          case 'Q':
//             veryQuietMode = true;
//             break;
//          case 'i':
//             ignoreCase = true;
//             break;
//          case 'V':
//             matchPath = false;
//             matchValue = true;
//             break;
//          case 'W':
//             matchPath = true;
//             matchValue = true;
//             break;
//          case 'I':
//             indentObjects = true;
//             break;
//          case '1':
//             printJustOne = true;
//             break;
//          case 'U':
//             printUniqueOnly = true;
//             break;
//          case 'E':
//             printEnclosingObject = true;
//             break;
//          case 'L':
//             lookupIdentifiers = true;
//             break;
//          default:
//             process.stderr.write(`Unknown flag: ${c}\n`);
//             process.exit(1);
//       }
//    }
//    args.shift();
// }

const args = cmdLineArgs(
   'jgrep',
   'JSON grep',
   [
      // TODO: Pattern
      { name: 'files', mandatory: true, multiple: true, defaultOption: true },
      { name: 'key', alias: 'k', type: Boolean, description: 'Print keys of matching properties' },
      { name: 'path', alias: 'p', type: Boolean, description: 'Print key paths of matching properties' },
      { name: 'value', alias: 'v', type: Boolean, description: 'Print values of matching properties -- This is the default' },
      { name: 'file', alias: 'f', type: Boolean, description: 'Print only the matching file name' },
      { name: 'quiet', alias: 'q', type: Boolean, description: 'Quiet mode -- Print nothing at all' },
      { name: 'ignoreCase', alias: 'i', type: Boolean, description: 'Ignore case when matching' },
      { name: 'matchValue', alias: 'V', type: Boolean, description: 'Match property value instead of property key' },
      // TODO: Discard?
      { name: 'matchBoth', alias: 'W', type: Boolean, description: 'Match both property key and value (with two patterns as arguments)' },
      { name: 'one', alias: 'o', type: Boolean, description: 'Print only one match for each input file' },
      { name: 'indent', alias: 'I', type: Boolean, description: 'Print object values indented on multiple lines' },
      { name: 'unique', alias: 'U', type: Boolean, description: 'Print each property value only once for each file' },
      { name: 'enclosing', alias: 'E', type: Boolean, description: 'Print the enclosing object of the matching property' },
      { name: 'lookup', alias: 'L', type: Boolean, description: 'When property keys are printed, print values looked up from files listed in environment variable JGREP_ID_FILES' }
   ]
)

// if (args.length < 1) {
//    console.log('Usage: jgrep -k -p -v -q -Q -i -V -W -1 -I -U -E -L -F -P <Pattern> [Filenames]');
//    console.log('');
//    console.log('-k\tPrint keys of matching properties');
//    console.log('-p\tPrint key paths of matching properties');
//    console.log('-v\tPrint values of matching properties -- This is the default');
//    console.log('-q\tQuiet mode -- Print only the matching file');
//    console.log('-Q\tQuiet mode -- Print nothing at all');
//    console.log('');
//    console.log('-i\tIgnore case when matching');
//    console.log('-V\tMatch property value instead of property key');
//    console.log('-W\tMatch both property key and value (with two patterns as arguments)');
//    console.log('');
//    console.log('-1\tPrint only one match for each input file');
//    console.log('-I\tPrint object values indented on multiple lines');
//    console.log('-U\tPrint each property value only once for each file');
//    console.log('-E\tPrint the enclosing object of the matching property');
//    console.log('-L\tWhen property keys are printed, print values looked up from files\n\tlisted in environment variable JGREP_ID_FILES');
//    process.exit(1);
// }

if (!printKey && !printPath && !printValue && !quietMode && !veryQuietMode) {
   printValue = true;
}
if (printPath && printKey) {
   process.stderr.write('ERROR: Flags -p and -k are mutually exclusive\n');
   process.exit(1);
}

if (matchPath)
   patternPath = new RegExp(args.shift(), ignoreCase ? 'i' : undefined);
if (matchValue)
   patternValue = new RegExp(args.shift(), ignoreCase ? 'i' : undefined);

/* Read identifier files */
const ids = {};
if (lookupIdentifiers) {
   if (!process.env.JGREP_ID_FILES) {
      process.stderr.write('ERROR: Environment variable JGREP_ID_FILES is not set');
      process.exit(1);
   }
   for (const filename of process.env.JGREP_ID_FILES.split(';').map(filename => filename.trim()).filter(filename => filename.length > 0)) {
      if (!fs.existsSync(filename)) {
         process.stderr.write(`WARNING: Identifier file does not exist: ${filename}\n`);
         await new Promise(res => setTimeout(res, 3000));
      } else if (fs.statSync(filename).isDirectory()) {
         process.stderr.write(`WARNING: Identifier file is a directory: ${filename}\n`);
         await new Promise(res => setTimeout(res, 3000));
      } else
         for (const [id, pattern] of fs.readFileSync(filename).toString().split('\n').filter(id => id.match(/;/)).map(line => line.split(';')))
            ids[id] = pattern;
   }
}


const processInput = (content, filename = null) => {
   if (args.length > 1)
      currentFile = filename;

   uniqueValues = {};

   traverse(content);

   for (const { output, count } of Object.values(uniqueValues).sort((o1, o2) => o1.order - o2.order)) {
      process.stdout.write(output);
      if (count > 1)
         process.stdout.write(`  (+${count - 1} duplicates)`);
      process.stdout.write('\n');
   }
};

/* Read JSON file and return it as an Object.

If the filename ends with ".gz" or ".br", it is decompressed first. If the filename
contains ".jsonc", then comments are removed before the JSON is parsed. */

const jsonRead = filename => {
   let input = fs.readFileSync(filename);
   if (filename.endsWith('.gz'))
      input = zlib.gunzipSync(input);
   if (filename.endsWith('.br'))
      input = zlib.brotliDecompressSync(input);
   if (filename.includes('.jsonc'))
      input = input.toString().replaceAll(/\/\*.*?\*\//gs, '').replaceAll(/\/\/.*$/gm, '');
   return JSON.parse(input);
}

try {
   /* Process named input files */
   if (args.length > 0) {
      for (const filename of args) {
         if (fs.statSync(filename).isDirectory()) {
            console.warn('WARNING: Ignoring directory:', filename);
            continue;
         }
         processInput(jsonRead(filename), filename);
      }
      process.exit(matchesFound ? 0 : 1);
   }

   /* Process stdin */
   else {
      const chunks = [];
      for await (const chunk of process.stdin)
         chunks.push(chunk);

      let data = Buffer.concat(chunks);
      if (data[0] === 0x1f && data[1] === 0x8b)
         data = zlib.gunzipSync(data);
      // Note: Brotli cannot be detected from input stream so it's not handled

      processInput(JSON.parse(data));
      process.exit(matchesFound ? 0 : 1);
   }

} catch (err) {
   process.stderr.write(err.message);
   process.exit(1);
}