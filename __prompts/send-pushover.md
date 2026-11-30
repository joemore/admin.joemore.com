# Development instructions

Send one Pushover after finishing a task that takes longer than one minute. Supply a short, non-sensitive title and completion summary.

```sh
node "/Users/joegilmore/Develop/JoeMore/joemore.com/scripts/send-pushover.mjs" "Joemore.com" "Finished the requested task"
```

After the relay cutover, supply `PUSHOVER_RELAY_TOKEN` through the sender's secret store. During the pre-deployment transition, an operator who already has the provider credentials can send directly using the following command. Load the existing server-only environment locally and keep its contents out of logs.

```sh
node --env-file="/Users/joegilmore/Develop/JoeMore/joemore.com/.env.local" "/Users/joegilmore/Develop/JoeMore/joemore.com/scripts/send-pushover.mjs" --provider "Joemore.com" "Finished the requested task"
```

The sender uses HTTPS POST. Check the acknowledgment before retrying.
