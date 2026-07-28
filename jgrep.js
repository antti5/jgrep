#!/usr/bin/env node

import fs from 'fs';
import zlib from 'zlib';
import cmdLineArgs from '@antti5/cmd-line-args';
import { decodeXZ } from 'xz-compat';


let regex = null;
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
      if (!args.matchValue)
         match = path.match(regex);
      else if (args.matchValue && !(value instanceof Object))
         match = String(value).match(regex);

      if (match) {

         /* In quiet mode exit immediately */
         if (args.quiet)
            process.exit(0);

         matchesFound = true;

         let output = '';

         /* Print file name, if processing a file */
         if (currentFile)
            output += currentFile + (args.key || args.path || args.value ? ': ' : '');

         /* Print whole key path, or alternatively just the key. If any part of the path stack
         is a specified identifier, replace the identifier with the respective string in output. */
         if (args.key || args.path)
            output +=
               pathStack.slice(args.path ? 0 : -1).map(s => s in ids ? `<${ids[s]}>`.replaceAll(' ', '_') : s).join('.') +
               (args.value ? ' = ' : '');

         /* Print the value */
         if (args.value) {

            /* Use either the enclosing object or the property value */
            const printedValue = args.enclosing ? o : value;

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

                  args.indent ? 3 : undefined
               );

               /* When printing an object value on multiple lines, add an empty line after it
               to make the output more readable. */
               if (args.indent)
                  output += '\n';
            }

            else
               output += printedValue?.toString() ?? '(null)';
         }

         /* If printing only unique values, store the output and their counts */
         if (args.unique && args.value) {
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
         if (args.one) {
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


const args = cmdLineArgs(
   'jgrep',
   'JSON grep',
   [
      { name: 'pattern', positional: true, mandatory: true, description: 'JavaScript regular expression' },
      { name: 'files', positional: true, multiple: true, description: 'Files to search -- If none are given standard input is used' },
      { name: 'key', alias: 'k', type: Boolean, description: 'Print keys of matching properties' },
      { name: 'path', alias: 'p', type: Boolean, description: 'Print key paths of matching properties' },
      { name: 'value', alias: 'v', type: Boolean, description: 'Print values of matching properties -- Default mode' },
      { name: 'file', alias: 'f', type: Boolean, description: 'Print only the matching file name' },
      { name: 'quiet', alias: 'q', type: Boolean, description: 'Quiet mode -- Print nothing at all' },
      { name: 'ignoreCase', alias: 'i', type: Boolean, description: 'Ignore case when matching' },
      { name: 'matchValue', alias: 'V', type: Boolean, description: 'Match property value instead of property key' },
      { name: 'one', alias: 'o', type: Boolean, description: 'Print only one match for each input file' },
      { name: 'indent', alias: 'I', type: Boolean, description: 'Print object values indented on multiple lines' },
      { name: 'unique', alias: 'U', type: Boolean, description: 'Print each property value only once for each file' },
      { name: 'enclosing', alias: 'E', type: Boolean, description: 'Print the enclosing object of the matching property' },
      { name: 'lookup', alias: 'L', type: Boolean, description: 'When property keys are printed, print values looked up from files listed in environment variable JGREP_ID_FILES' }
   ]
)

regex = new RegExp(args.pattern, args.ignoreCase ? 'i' : undefined);

if (!args.key && !args.path && !args.value && !args.file && !args.quiet)
   args.value = true;

if (args.path && args.key) {
   process.stderr.write('ERROR: Flags --path and --key are mutually exclusive\n');
   process.exit(1);
}


/* Read identifier files */
const ids = {};
if (args.lookup) {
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
   if (args.files.length > 1)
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

If the filename ends with ".gz", ".xz" or ".br", it is decompressed first. If the
filename contains ".jsonc", then comments are removed before the JSON is parsed. */

const jsonRead = async filename => {
   let input = fs.readFileSync(filename);
   if (filename.endsWith('.gz'))
      input = zlib.gunzipSync(input);
   if (filename.endsWith('.br'))
      input = zlib.brotliDecompressSync(input);
   if (filename.endsWith('.xz'))
      input = await decodeXZ(input);
   if (filename.includes('.jsonc'))
      input = input.toString().replaceAll(/\/\*.*?\*\//gs, '').replaceAll(/\/\/.*$/gm, '');
   return JSON.parse(input);
}

try {
   /* Process named input files */
   if (args.files.length > 0) {
      for (const filename of args.files) {
         if (fs.statSync(filename).isDirectory()) {
            console.warn('WARNING: Ignoring directory:', filename);
            continue;
         }
         processInput(await jsonRead(filename), filename);
      }
      process.exit(matchesFound ? 0 : 1);
   }

   /* Process stdin */
   else {
      const chunks = [];
      for await (const chunk of process.stdin)
         chunks.push(chunk);

      let buf = Buffer.concat(chunks);
      if (buf.slice(0, 2).equals(Buffer.from('1F8B', 'hex')))
         buf = zlib.gunzipSync(buf);
      else if (buf.slice(0, 6).equals(Buffer.from('FD377A585A00', 'hex')))
         buf = await decodeXZ(buf);
      // Note: Brotli cannot be detected from input stream so it's not handled

      processInput(JSON.parse(buf));
      process.exit(matchesFound ? 0 : 1);
   }

} catch (err) {
   process.stderr.write(err.message);
   process.exit(1);
}