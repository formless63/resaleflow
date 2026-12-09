import {hydrateRoot} from 'react-dom/client';
import {NetlibsRichTextExample} from '../src/integrations/rich-text/NetlibsExample';
const root=document.getElementById('root');if(!root)throw new Error('Missing fixture root');
hydrateRoot(root,<NetlibsRichTextExample/>);
