#!/bin/zsh
# openuse conversions: downloads, GitHub clicks, installs, agents connected.
# usage: scripts/stats.sh [days=1]   (needs CLOUDFLARE_API_TOKEN, or ~/.config/open-use/cloudflare-token)
DAYS=${1:-1}
T=${CLOUDFLARE_API_TOKEN:-$(cat ~/.config/open-use/cloudflare-token 2>/dev/null)}
A=290eb84dd819e57d96f3dff61f13a09d
q() { curl -s -X POST -H "Authorization: Bearer $T" "https://api.cloudflare.com/client/v4/accounts/$A/analytics_engine/sql" --data "$1 FORMAT TabSeparated"; }
W="timestamp > NOW() - INTERVAL '$DAYS' DAY AND blob2 != 'test'"
echo "Last $DAYS day(s)"
echo "\nFunnel"; q "SELECT blob1 AS step, SUM(_sample_interval) AS n FROM openuse_events WHERE $W GROUP BY step ORDER BY n DESC"
echo "\nDownloads by button"; q "SELECT blob2 AS src, SUM(_sample_interval) AS n FROM openuse_events WHERE $W AND blob1 = 'download' GROUP BY src ORDER BY n DESC"
echo "\nDownloads by referrer"; q "SELECT blob3 AS ref, SUM(_sample_interval) AS n FROM openuse_events WHERE $W AND blob1 = 'download' GROUP BY ref ORDER BY n DESC LIMIT 10"
echo "\nInstalls by country"; q "SELECT blob4 AS country, SUM(_sample_interval) AS n FROM openuse_events WHERE $W AND blob1 = 'install' GROUP BY country ORDER BY n DESC LIMIT 10"
