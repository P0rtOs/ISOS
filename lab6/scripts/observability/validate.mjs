import { compose } from './support.mjs';

compose('config', '--quiet');
console.log(compose('run', '--rm', '--no-deps', '--entrypoint', '/bin/promtool', 'prometheus', 'check', 'config', '/etc/prometheus/prometheus.yml'));
console.log(compose('run', '--rm', '--no-deps', '--entrypoint', '/bin/promtool', 'prometheus', 'test', 'rules', '/etc/prometheus/alerts.test.yml'));
console.log(compose('run', '--rm', '--no-deps', '--entrypoint', '/bin/amtool', 'alertmanager', 'check-config', '/etc/alertmanager/alertmanager.yml'));
