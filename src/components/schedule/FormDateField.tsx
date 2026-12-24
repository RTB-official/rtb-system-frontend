import DatePicker from "../ui/DatePicker";

type FormDateFieldProps = {
    label: string;
    value: string;
    onChange: (value: string) => void;
    error?: string;
};

/** 양식의 날짜. 일정이 해를 넘길 수 있어 앞뒤 1년까지 고를 수 있다. */
export default function FormDateField(props: FormDateFieldProps) {
    const year = new Date().getFullYear();
    return <DatePicker {...props} minYear={year - 1} maxYear={year + 1} />;
}
