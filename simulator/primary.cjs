'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const filename = join(__dirname, '..', 'src', 'Primary.js');
const script = new vm.Script(readFileSync(filename, 'utf8'), { filename });

// Une instance par scénario. Le temps, les lectures et les acquittements sont indépendants.
function createBench() {
    return startScript(new Map(), 3000000, 1700000000000);
}

function startScript(storage, uptime, wallOffset) {
    let tick;
    const reads = [];
    const commands = [];
    const subscriptions = new Map();
    const monitoring = [];
    const stepComponent = { available: true, writes: [] };

    function call(method, params, callback, userData) {
        switch (method) {
            case 'Shelly.GetStatus':
                reads.push(callback);
                break;
            case 'Switch.Set':
                commands.push({
                    on: params.on,
                    sequence: userData,
                    // Une réponse peut être tardive, dupliquée ou absente.
                    reply(code = 0) {
                        callback({}, code, code ? 'Erreur simulée' : '', userData);
                    }
                });
                break;
            case 'Virtual.Add':
            case 'HTTP.GET':
                // Le secondaire et la création du composant virtuel restent hors scénario.
                break;
            default:
                throw new Error('RPC non simulée ' + method);
        }
    }

    const context = vm.createContext({
        Shelly: { call, getUptimeMs: () => uptime },
        Date: { now: () => wallOffset + uptime },
        Script: { storage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value)
        } },
        Timer: {
            set(delay, repeat, callback) {
                if (repeat) tick = callback;
                return 1;
            },
            clear() {}
        },
        MQTT: {
            isConnected: () => true,
            subscribe: (topic, handler) => subscriptions.set(topic, handler),
            publish(topic, payload) {
                if (topic === 'shelly/stove/monitoring') monitoring.push(JSON.parse(payload));
            }
        },
        Virtual: {
            getHandle(id) {
                if (id !== 'number:200' || !stepComponent.available) return null;
                return { setValue(value) { stepComponent.writes.push(value); } };
            }
        },
        print() {}
    });
    script.runInContext(context);

    function advance(ms) {
        if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError('Durée invalide');
        uptime += ms;
    }

    // Le script demande sa première lecture au chargement.
    function begin(ms = 10000) {
        advance(ms);
        tick();
    }

    function respond({
        out = 50, inlet = out - 2, body = 47, on = false, power = on ? 42 : 0,
        errors, relay = { output: on, apower: power, source: 'HTTP' }, rpcError = 0
    } = {}, index = 0) {
        const [callback] = reads.splice(index, 1);
        if (!callback) throw new Error('Aucune lecture en attente');
        const status = {
            'temperature:102': { tC: out },
            'temperature:100': { tC: inlet },
            'temperature:101': { tC: body }
        };
        if (relay !== null) {
            status['switch:0'] = { ...relay };
            if (errors !== undefined) status['switch:0'].errors = errors;
        }
        const count = monitoring.length;
        callback(rpcError ? null : status, rpcError);
        return monitoring.length > count ? monitoring.at(-1) : undefined;
    }

    function step(sample, ms = 10000) {
        if (!reads.length) begin(ms);
        return respond(sample);
    }

    function send(data) {
        const topic = 'shelly/stove/control';
        subscriptions.get(topic)(topic, JSON.stringify(data));
    }

    function configure(data) {
        const topic = 'shelly/stove/config/set';
        subscriptions.get(topic)(topic, JSON.stringify(data));
    }

    return {
        advance, begin, respond, step, send, configure, commands, monitoring, stepComponent,
        // Nouveau contexte, copie du stockage et aucune réponse héritée.
        restart({ reboot = false } = {}) {
            const nextUptime = reboot ? 0 : uptime;
            return startScript(new Map(storage), nextUptime, wallOffset + uptime - nextUptime);
        },
        shiftWallClock(ms) { wallOffset += ms; },
        inspect: expression => vm.runInContext(expression, context)
    };
}

module.exports = { createBench };
