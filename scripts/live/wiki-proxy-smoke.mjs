import axios from 'axios';
import { execSync } from 'child_process';
import { HttpsProxyAgent } from 'https-proxy-agent';

const out = execSync(
    "powershell -NoProfile -Command \"$p=Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'; if($p.ProxyEnable -ne 1){''} else {$p.ProxyServer}\"",
    { encoding: 'utf8', windowsHide: true }
).trim();
const proxy = out.includes('://') ? out : `http://${out}`;
console.log('proxy', proxy);
const agent = new HttpsProxyAgent(proxy);
const res = await axios.get('https://zh.wikipedia.org/w/api.php', {
    params: { action: 'query', list: 'search', srsearch: '滕王阁', srlimit: 1, format: 'json' },
    headers: {
        'User-Agent':
            'AI-Proofread-Extension/1.11.2 (https://github.com/ah21/ai-proofread-vscode-extension) bot',
    },
    httpsAgent: agent,
    proxy: false,
    timeout: 25000,
    validateStatus: () => true,
});
console.log('OK', res.status, JSON.stringify(res.data).slice(0, 200));
