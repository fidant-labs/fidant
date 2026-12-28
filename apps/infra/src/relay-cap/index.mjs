import {
  GetInstanceMetricDataCommand,
  GetInstancesCommand,
  LightsailClient,
  PutInstancePublicPortsCommand,
} from "@aws-sdk/client-lightsail";
import { GetParameterCommand, PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { configFromEnv, required, runOnce } from "./cap.mts";

const lightsail = new LightsailClient({});
const ssm = new SSMClient({});
const parameter = required(process.env, "STATE_PARAMETER");

async function metricSum(instanceName, metricName, startTime, endTime) {
  const { metricData = [] } = await lightsail.send(
    new GetInstanceMetricDataCommand({
      instanceName,
      metricName,
      period: 3600,
      statistics: ["Sum"],
      unit: "Bytes",
      startTime,
      endTime,
    }),
  );
  return metricData.reduce((sum, point) => sum + (point.sum ?? 0), 0);
}

const deps = {
  async boxTraffic(box, start, end) {
    const [received, sent] = await Promise.all([
      metricSum(box, "NetworkIn", start, end),
      metricSum(box, "NetworkOut", start, end),
    ]);
    return { in: received, out: sent };
  },
  async readState() {
    try {
      const { Parameter } = await ssm.send(new GetParameterCommand({ Name: parameter }));
      return Parameter?.Value;
    } catch (error) {
      if (error?.name === "ParameterNotFound") {
        return undefined;
      }
      throw error;
    }
  },
  async writeState(json) {
    await ssm.send(
      new PutParameterCommand({ Name: parameter, Value: json, Type: "String", Overwrite: true }),
    );
  },
  async putPorts(box, ports) {
    await lightsail.send(
      new PutInstancePublicPortsCommand({ instanceName: box, portInfos: ports }),
    );
  },
  async boxNames() {
    const names = [];
    let pageToken;
    do {
      const page = await lightsail.send(new GetInstancesCommand({ pageToken }));
      names.push(...(page.instances ?? []).map((instance) => instance.name ?? ""));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return names;
  },
  log: console.log,
};

export async function handler() {
  await runOnce(deps, configFromEnv(process.env), new Date());
}
