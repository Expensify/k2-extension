// K2 to-do companion plugin for OpenCode. It reports each prompt, the chat's title, and whether the chat is working,
// ready for review, or waiting on you, so the chat shows on the to-do list of the K2 dashboard.
// `k2_todo.py install` copies this file to ~/.config/opencode/plugins/ with the script path filled in.
import {spawn} from 'node:child_process';

const SCRIPT = '__K2_TODO_SCRIPT__';

const STATES = {
    'session.idle': 'ready',
    'session.error': 'ready',
    'permission.asked': 'needs_input',
    'question.asked': 'needs_input',
    'permission.replied': 'working',
    'question.replied': 'working',
    'question.rejected': 'working',
};

// OpenCode only accepts functions as exports, so everything else stays inside the plugin
export const K2Todo = async ({client, directory}) => {
    const parentByID = new Map();
    const titleByID = new Map();

    // Subagent chats belong to the chat that started them, so they aren't reported on their own
    async function isSubagent(sessionID) {
        if (!parentByID.has(sessionID)) {
            try {
                const response = await client.session.get({path: {id: sessionID}});
                parentByID.set(sessionID, (response.data && response.data.parentID) || null);
            } catch (error) {
                return false;
            }
        }
        return !!parentByID.get(sessionID);
    }

    function report(payload) {
        const child = spawn('python3', [SCRIPT, 'opencode'], {stdio: ['pipe', 'ignore', 'ignore']});
        child.on('error', () => {});
        child.stdin.end(JSON.stringify({...payload, cwd: directory}));
    }

    return {
        'chat.message': async (input, output) => {
            if (await isSubagent(input.sessionID)) {
                return;
            }
            const prompt = output.parts
                .filter(part => part.type === 'text' && !part.synthetic)
                .map(part => part.text)
                .join('\n');
            report({kind: 'prompt', session: input.sessionID, prompt});
        },
        event: async ({event}) => {
            // OpenCode names each chat, and K2 shows that name when you pick a chat to link to a task
            const info =
                event.type === 'session.updated' && event.properties && event.properties.info;
            if (info) {
                parentByID.set(info.id, info.parentID || null);
                if (!info.parentID && info.title && titleByID.get(info.id) !== info.title) {
                    titleByID.set(info.id, info.title);
                    report({kind: 'title', session: info.id, title: info.title});
                }
                return;
            }
            const state = STATES[event.type];
            const sessionID = event.properties && event.properties.sessionID;
            if (!state || !sessionID || (await isSubagent(sessionID))) {
                return;
            }
            report({kind: 'state', session: sessionID, state});
        },
    };
};
