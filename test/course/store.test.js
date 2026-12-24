import {describe,test as base,expect,vi} from "vitest";
import {persistOnce} from "../../src/course/store.js";

const test=base.extend({
  storage:async({},use)=>{
    await use({persist:vi.fn(async()=>true)});
  }
});

describe("persistOnce",()=>{
  test("asks the browser to keep the storage only once",async({storage})=>{
    // given
    const persist=persistOnce(storage);

    // when
    const results=await Promise.all([persist(),persist(),persist()]);

    // then
    expect(storage.persist).toHaveBeenCalledTimes(1);
    expect(results).toEqual([true,true,true]);
  });

  test("answers false when the browser refuses",async({storage})=>{
    // given
    storage.persist.mockRejectedValue(new Error("denied"));
    const persist=persistOnce(storage);

    // when
    const kept=await persist();

    // then
    expect(kept).toBe(false);
  });

  test("answers false without a storage manager",async()=>{
    // given
    const persist=persistOnce(undefined);

    // when
    const kept=await persist();

    // then
    expect(kept).toBe(false);
  });
});
